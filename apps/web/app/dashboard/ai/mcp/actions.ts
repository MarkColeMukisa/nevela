"use server";

import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";
import { listAgentKeys } from "../../account/agents/actions";

export interface CheckLine {
  ok: boolean;
  /** What was found, in a sentence. */
  detail: string;
}

export interface ConnectionCheck {
  /** Whether the MCP server answers at the address AI apps are given. */
  server: CheckLine;
  /** Whether the assistant's model answers; null when the assistant is switched off. */
  model: (CheckLine & { provider: string; model: string | null; milliseconds?: number }) | null;
}

/**
 * The MCP page's Test: asks the MCP server (when it's on) at its public address (from this server, as an AI
 * app would, without a key: it should answer "sign in"), and asks the model one tiny question.
 * The address is the API's, never one the browser sends.
 */
export async function checkConnectionAction(): Promise<{ ok: true; data: ConnectionCheck } | { ok: false; error: string }> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const keys = await listAgentKeys();
  const [server, model] = await Promise.all([
    keys ? checkServer(keys.meta.url) : Promise.resolve({ ok: false, detail: "Switched off: set NEVELA_MCP=true in the API's .env to let AI apps connect." }),
    checkModel(),
  ]);
  return { ok: true, data: { server, model } };
}

async function checkServer(url: string): Promise<CheckLine> {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    return { ok: false, detail: `${url} isn't a web address. Set NEVELA_MCP_URL (or APP_URL) to the address AI apps reach.` };
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "nevela-check", version: "1" } } }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
      redirect: "manual",
    });
    const asks = response.headers.get("www-authenticate") ?? "";
    if (response.status === 401 && asks.includes("resource_metadata")) {
      return { ok: true, detail: `It answers at ${host} and asks AI apps to sign in, as it should.` };
    }
    if (response.status === 401 && asks.includes('realm="mcp"')) {
      return { ok: true, detail: `It answers at ${host}, to agent keys only: signing in from an AI app, which claude.ai and ChatGPT need, isn't set up. Run php nevela migrate.` };
    }
    if (response.ok) return { ok: true, detail: `It answers at ${host}.` };
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, detail: `${host} redirects elsewhere (${response.status}). AI apps don't follow that: use the final address.` };
    }
    return { ok: false, detail: `${host} answered ${response.status}, not the MCP server. Check the address points at this app's API.` };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { ok: false, detail: timedOut ? `${host} didn't answer within 8 seconds.` : `Nothing answered at ${host} from this server. Is the API running there?` };
  }
}

async function checkModel(): Promise<ConnectionCheck["model"]> {
  const response = await laravel("_nevela/assistant/check", { method: "POST" });
  if (response.status === 404) return null;
  if (response.status === 429) return { ok: false, detail: "Tested a lot just now. Try again in a minute.", provider: "", model: null };
  if (!response.ok) return { ok: false, detail: "The API couldn't run the test.", provider: "", model: null };
  const data = (response.body as { data: { ok: boolean; detail?: string; answer?: string; milliseconds?: number; provider: string; model: string | null } }).data;
  return data.ok
    ? { ok: true, detail: `It answered in ${((data.milliseconds ?? 0) / 1000).toFixed(1)} s. The key and model work.`, provider: data.provider, model: data.model, milliseconds: data.milliseconds }
    : { ok: false, detail: data.detail ?? "It didn't answer.", provider: data.provider, model: data.model };
}
