import Constants from "expo-constants";
import { Platform } from "react-native";

import * as storage from "./storage";

/**
 * The only `fetch` to Laravel. Every screen goes through `api`.
 *
 * The dashboard reaches Laravel through its own server and keeps the token in a cookie.
 * A phone has no such server: it calls Laravel itself, with the token as a Bearer header,
 * and keeps the token in the device's keychain (lib/storage.ts).
 */

/**
 * Where the API is.
 *
 * 1. EXPO_PUBLIC_API_URL when set, such as https://api.example.com/api: a deployed app.
 * 2. While developing, the address this phone already used to reach the Expo dev server.
 *    `localhost` on a phone is the phone, so the computer's address on the network is the
 *    one that works, and it changes with the network: better found than written down.
 * 3. The emulator's name for the computer (Android), or localhost (iOS simulator, web).
 *
 * EXPO_PUBLIC_API_PORT is the port `nevela dev` serves the API on. It writes that into
 * .env.local each time it starts, so the two agree when 8000 was taken.
 */
function resolveApiUrl(): string {
  const explicit = process.env.EXPO_PUBLIC_API_URL;
  if (explicit) return explicit.replace(/\/+$/, "");

  const port = process.env.EXPO_PUBLIC_API_PORT || "8000";
  const hostUri = Constants.expoConfig?.hostUri ?? "";
  const host = hostUri.split(":")[0];
  if (Platform.OS !== "web" && host && host !== "localhost" && host !== "127.0.0.1") {
    return `http://${host}:${port}/api`;
  }
  return Platform.OS === "android" ? `http://10.0.2.2:${port}/api` : `http://127.0.0.1:${port}/api`;
}

export const API_URL = resolveApiUrl();

/** A request that takes longer than this is given up on, so a screen is never left waiting on a server that isn't there. */
const TIMEOUT_MS = 30_000;
/** A photo over a phone's connection is given longer. */
const UPLOAD_TIMEOUT_MS = 120_000;
/** A token this close to its end is swapped before it is used, not after it fails. */
const RENEW_BEFORE_MS = 30_000;

const KEYS = { access: "nevela.token", expires: "nevela.expiresAt", refresh: "nevela.refreshToken" } as const;

export interface TokenPair {
  token: string;
  expiresAt?: string | null;
  refreshToken?: string | null;
}

/** What Laravel said when it refused: its message, its `code`, and which fields were wrong. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
    readonly issues: { path: string; message: string }[] = [],
    readonly body: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** The message for one field of a form, when the refusal was about it. */
  issue(path: string): string | undefined {
    return this.issues.find((issue) => issue.path === path)?.message;
  }
}

/** The request never got an answer: no network, the wrong address, or the API isn't running. */
export class UnreachableError extends Error {
  constructor(readonly url: string) {
    super(`Couldn't reach the server at ${url}.`);
    this.name = "UnreachableError";
  }
}

/**
 * The server was reached and didn't answer in time. Unlike a server that can't be
 * reached, it may have done what was asked: a change may well have been made.
 */
export class SlowAnswerError extends Error {
  constructor(readonly change: boolean) {
    super("The server took too long to answer.");
    this.name = "SlowAnswerError";
  }
}

/**
 * How a swap of the refresh token went. "ended" is Laravel saying the sign-in is over.
 * "failed" is anything else (no network, a 500): nothing was learnt about the sign-in,
 * so it is kept and the swap can be tried again.
 */
type Renewal = "renewed" | "ended" | "failed";

let cached: { access: string | null; expires: number | null; refresh: string | null } | null = null;
let refreshing: Promise<Renewal> | null = null;
let onSignedOut: (() => void) | null = null;

/** What a request that needs confirming answered (428): the challenge, and the ways to confirm it. */
export interface ConfirmAsked {
  error: string;
  challenge: string;
  methods: ("password" | "email" | "totp" | "passkey")[];
  /** A few minutes' window for this sign-in (changing who can sign in), rather than this one request. */
  window: boolean;
}

/** Asks the person to confirm it's them, and answers with what POST auth/confirm gave, or null when they didn't. */
type Confirmer = (asked: ConfirmAsked) => Promise<{ confirmation?: string } | null>;
let onConfirm: Confirmer | null = null;

async function tokens() {
  if (cached === null) {
    const [access, expires, refresh] = await Promise.all([storage.getItem(KEYS.access), storage.getItem(KEYS.expires), storage.getItem(KEYS.refresh)]);
    const at = expires ? Date.parse(expires) : NaN;
    cached = { access, expires: Number.isNaN(at) ? null : at, refresh };
  }
  return cached;
}

async function send(path: string, init: RequestInit, timeout = TIMEOUT_MS): Promise<Response> {
  const url = `${API_URL}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) throw new SlowAnswerError((init.method ?? "GET") !== "GET");
    throw new UnreachableError(API_URL);
  } finally {
    clearTimeout(timer);
  }
}

async function parse(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function refusal(response: Response, body: unknown): ApiError {
  const data = (typeof body === "object" && body !== null ? body : {}) as { error?: unknown; message?: unknown; code?: unknown; issues?: unknown };
  const message = typeof data.error === "string" ? data.error : typeof data.message === "string" ? data.message : `The server answered ${response.status}.`;
  const issues = Array.isArray(data.issues) ? (data.issues as { path: string; message: string }[]) : [];
  return new ApiError(message, response.status, typeof data.code === "string" ? data.code : null, issues, body);
}

/**
 * Swap the refresh token for a new pair. One swap at a time: a refresh token works once,
 * so two screens asking together must share the answer.
 */
function refresh(): Promise<Renewal> {
  refreshing ??= (async (): Promise<Renewal> => {
    try {
      const held = await tokens();
      if (!held.refresh) return "ended";
      const response = await send("/auth/refresh", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: held.refresh }),
      });
      // 401 is the sign-in having ended (idle, expired, signed out elsewhere). Anything
      // else, such as a 500, is the server's trouble and says nothing about the sign-in.
      if (response.status === 401) return "ended";
      if (!response.ok) return "failed";
      await api.setTokens((await parse(response)) as TokenPair);
      return "renewed";
    } catch {
      return "failed"; // offline, or the answer couldn't be kept
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

interface Options {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Sent as JSON. */
  body?: unknown;
  /** A file, sent as it is: the body of the request is the file, and `type` what it is. */
  file?: { body: Blob; type: string };
  /** A form, sent as multipart/form-data. Its Content-Type, with the boundary, is the form's own to set. */
  form?: FormData;
  /** Longer than the usual wait, for a photo going up over a phone's connection. */
  timeout?: number;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** False for the endpoints that sign a person in: there is no token to send yet. */
  auth?: boolean;
}

async function request<T>(path: string, { method = "GET", body, file, form, query, auth = true, timeout }: Options = {}): Promise<T> {
  const search = Object.entries(query ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");
  const target = search ? `${path}?${search}` : path;

  const attempt = async (extra: Record<string, string> = {}): Promise<Response> => {
    const headers: Record<string, string> = { Accept: "application/json", ...extra };
    if (file) headers["Content-Type"] = file.type;
    else if (body !== undefined && !form) headers["Content-Type"] = "application/json";
    if (auth) {
      const held = await tokens();
      if (held.access) headers.Authorization = `Bearer ${held.access}`;
    }
    return send(target, { method, headers, body: form ?? (file ? file.body : body === undefined ? undefined : JSON.stringify(body)) }, timeout);
  };

  if (auth) {
    const held = await tokens();
    if (held.access && held.refresh && held.expires !== null && held.expires - Date.now() < RENEW_BEFORE_MS) await refresh();
  }

  let response = await attempt();
  if (response.status === 401 && auth) {
    // The token was refused. Only Laravel refusing the refresh token too ends the sign-in:
    // a swap that failed for another reason leaves it as it is, to be tried again.
    const renewal = await refresh();
    if (renewal === "renewed") response = await attempt();
    else if (renewal === "failed") throw new ApiError("Couldn't confirm your sign-in with the server just now. Try again in a moment.", 503, "RENEWAL_FAILED");
  }

  let data = await parse(response);
  // Something that matters, which the API wants confirmed (Laravel's Auth\Confirmation): ask, then
  // send the same request again, once, with what the confirmation gave.
  if (response.status === 428 && onConfirm && (data as { code?: unknown } | null)?.code === "CONFIRMATION_REQUIRED") {
    const confirmed = await onConfirm(data as ConfirmAsked);
    if (confirmed === null) throw new ApiError("Not done: it wasn't confirmed.", 428, "CONFIRMATION_CANCELLED");
    response = await attempt(confirmed.confirmation ? { "X-Nevela-Confirmation": confirmed.confirmation } : {});
    data = await parse(response);
  }
  if (!response.ok) {
    if (response.status === 401 && auth) {
      await api.clearTokens();
      onSignedOut?.();
    }
    throw refusal(response, data);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Options["query"], options: Pick<Options, "auth"> = {}) => request<T>(path, { query, ...options }),
  /** `timeout` for the few requests that take longer than a moment on the server: an assistant's turn. */
  post: <T>(path: string, body?: unknown, options: Pick<Options, "auth" | "timeout"> = {}) => request<T>(path, { method: "POST", body: body ?? {}, ...options }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body }),
  put: <T>(path: string, body: unknown) => request<T>(path, { method: "PUT", body }),
  delete: <T = null>(path: string) => request<T>(path, { method: "DELETE" }),
  /** PUT a file: the request's body is the file itself, which is how Laravel takes an upload. */
  upload: <T>(path: string, file: { body: Blob; type: string }, query?: Options["query"]) => request<T>(path, { method: "PUT", file, query, timeout: UPLOAD_TIMEOUT_MS }),
  /**
   * The same upload as a form, as a phone sends it: POST, with _method=PUT in the form,
   * since PHP reads a form only from a POST. Laravel takes the form's "file" part.
   */
  uploadForm: <T>(path: string, form: FormData, query?: Options["query"]) => request<T>(path, { method: "POST", form, query, timeout: UPLOAD_TIMEOUT_MS }),

  async hasToken(): Promise<boolean> {
    const held = await tokens();
    return Boolean(held.access || held.refresh);
  },

  /** Keep a new pair. A swap that answers `refreshToken: null` means "keep the one you have". */
  async setTokens(pair: TokenPair): Promise<void> {
    const held = await tokens();
    const at = pair.expiresAt ? Date.parse(pair.expiresAt) : NaN;
    cached = { access: pair.token, expires: Number.isNaN(at) ? null : at, refresh: pair.refreshToken ?? held.refresh };
    await Promise.all([
      storage.setItem(KEYS.access, pair.token),
      pair.expiresAt ? storage.setItem(KEYS.expires, pair.expiresAt) : storage.removeItem(KEYS.expires),
      cached.refresh ? storage.setItem(KEYS.refresh, cached.refresh) : storage.removeItem(KEYS.refresh),
    ]);
  },

  async clearTokens(): Promise<void> {
    cached = { access: null, expires: null, refresh: null };
    await Promise.all([storage.removeItem(KEYS.access), storage.removeItem(KEYS.expires), storage.removeItem(KEYS.refresh)]);
  },

  /** Called when a request needs the person to confirm it's them (see ConfirmProvider). */
  onConfirm(handler: Confirmer | null): void {
    onConfirm = handler;
  },

  /** Called when a request finds the sign-in has ended, so the app can show the sign-in screen. */
  onSignedOut(listener: (() => void) | null): void {
    onSignedOut = listener;
  },
};

/** What to show a person when a request failed. */
export function messageOf(error: unknown): string {
  if (error instanceof UnreachableError) return `Couldn't reach the server at ${error.url}. Check that the API is running and this device is on the same network.`;
  if (error instanceof SlowAnswerError) return error.change ? "The server took too long to answer, so this may or may not have been saved. Go back and look before trying again." : "The server took too long to answer. Pull down to try again.";
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}
