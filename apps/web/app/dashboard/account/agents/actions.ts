"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** An AI agent's key (Laravel's Mcp\AgentKeys), as Account → AI agents lists it. The secret is never in it. */
export interface AgentKey {
  id: string;
  name: string;
  writes: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

/** Where the MCP server is, whether keys may change records at all, and the most days a key of yours may last. */
export interface AgentKeysMeta {
  url: string;
  writes: boolean;
  mostDays: number | null;
}

export type AgentKeyResult<T> = { ok: true; data: T } | { ok: false; error: string; confirm?: ConfirmAsked };

/** Your keys, or null when the app's MCP server is switched off (NEVELA_MCP=false). */
export async function listAgentKeys(): Promise<{ data: AgentKey[]; meta: AgentKeysMeta } | null> {
  const response = await laravel("_nevela/agent-keys");
  return response.ok ? (response.body as { data: AgentKey[]; meta: AgentKeysMeta }) : null;
}

/** A new key. Laravel asks you to confirm it's you first; the secret comes back this once. */
export async function makeAgentKeyAction(input: { name: string; writes: boolean; days?: number }): Promise<AgentKeyResult<{ key: AgentKey; secret: string }>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel("_nevela/agent-keys", { method: "POST", body: input });
  if (!response.ok) {
    const confirm = confirmAskedOf(response);
    return { ok: false, error: accessError(response), ...(confirm ? { confirm } : {}) };
  }
  const body = response.body as { data: AgentKey; secret: string };
  revalidatePath("/dashboard/account/agents");
  return { ok: true, data: { key: body.data, secret: body.secret } };
}

export async function revokeAgentKeyAction(id: string): Promise<AgentKeyResult<null>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/agent-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) return { ok: false, error: accessError(response) };
  revalidatePath("/dashboard/account/agents");
  return { ok: true, data: null };
}
