"use server";

import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** The OAuth request an AI app sent the browser here with (Laravel's Mcp\OAuth), passed back as it came. */
export type ConnectRequest = Record<string, string>;

/** What the Connect page shows: which app, where it sends you back to, and what it asks for. */
export interface ConnectDetails {
  client: { id: string; name: string };
  redirectHost: string;
  asksToWrite: boolean;
  writesAllowed: boolean;
  server: string;
}

const FIELDS = ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "resource"];

function only(request: ConnectRequest): ConnectRequest {
  return Object.fromEntries(Object.entries(request).filter(([key, value]) => FIELDS.includes(key) && typeof value === "string"));
}

export async function connectDetails(request: ConnectRequest): Promise<{ ok: true; data: ConnectDetails } | { ok: false; error: string }> {
  const response = await laravel(`_nevela/oauth/consent?${new URLSearchParams(only(request))}`);
  return response.ok ? { ok: true, data: response.body as ConnectDetails } : { ok: false, error: accessError(response) };
}

/** Yes or no. A yes is confirmed first, as making a key is; either way, where the browser goes next. */
export async function decideConnectAction(
  request: ConnectRequest,
  answer: { approve: boolean; writes: boolean },
): Promise<{ ok: true; data: { redirect: string } } | { ok: false; error: string; confirm?: ConfirmAsked }> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel("_nevela/oauth/consent", { method: "POST", body: { ...only(request), ...answer } });
  if (!response.ok) {
    const confirm = confirmAskedOf(response);
    return { ok: false, error: accessError(response), ...(confirm ? { confirm } : {}) };
  }
  return { ok: true, data: response.body as { redirect: string } };
}
