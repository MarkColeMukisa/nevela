"use server";

import { accessError } from "@/lib/access";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** Whether the assistant can answer, and with what (Laravel's Assistant\Assistant). Never the key itself. */
export interface AssistantMeta {
  configured: boolean;
  provider: string;
  model: string | null;
  /** The variable to set for the provider's key ("GROQ_API_KEY"), when not configured. */
  keyVariable: string | null;
  /** Whether it may change records at all; each change still waits for your yes. */
  writes: boolean;
}

export interface AssistantConversationSummary {
  id: string;
  title: string;
  updatedAt: string | null;
}

export interface AssistantToolCall {
  name: string;
  arguments: Record<string, unknown>;
  /** What the tool gave back, as the model read it (cut short past 20,000 characters). "Error: …" when the API refused. */
  result?: string;
  denied?: boolean;
  failed?: boolean;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** The files attached to a message of the person's: their names, and how long each was. */
  files: AssistantFileNote[];
  tools: AssistantToolCall[];
  /** The turn used every step it may, so the answer may be part of one. */
  stopped?: boolean;
  createdAt: string | null;
}

export interface AssistantFileNote {
  name: string;
  characters: number;
}

/** A file read in the browser and sent along with a message, as text. */
export interface AssistantFile {
  name: string;
  text: string;
}

/** A change the assistant wants to make, waiting for the person's yes or no. */
export interface AssistantPending {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  reason: string | null;
}

export interface AssistantConversation {
  id: string;
  title: string | null;
  messages: AssistantMessage[];
  pending: AssistantPending[];
  meta: AssistantMeta;
}

export type AssistantResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

/** The person's conversations, or null when the assistant is off or isn't theirs. */
export async function listConversations(): Promise<{ data: AssistantConversationSummary[]; meta: AssistantMeta } | null> {
  const response = await laravel("_nevela/assistant");
  return response.ok ? (response.body as { data: AssistantConversationSummary[]; meta: AssistantMeta }) : null;
}

export async function loadConversation(id: string): Promise<AssistantConversation | null> {
  const response = await laravel(`_nevela/assistant/${encodeURIComponent(id)}`);
  return response.ok ? (response.body as AssistantConversation) : null;
}

function failed(response: { body: unknown; status: number }): { ok: false; error: string; code?: string } {
  const body = (response.body ?? {}) as { code?: string };
  return { ok: false, error: accessError(response), ...(body.code ? { code: body.code } : {}) };
}

/** A message, in a new conversation (null) or a continuing one. The whole turn runs before this answers. */
export async function sendAssistantMessage(conversation: string | null, message: string, files: AssistantFile[] = []): Promise<AssistantResult<AssistantConversation>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel("_nevela/assistant", { method: "POST", body: { message, ...(conversation ? { conversation } : {}), ...(files.length > 0 ? { files } : {}) } });
  return response.ok ? { ok: true, data: response.body as AssistantConversation } : failed(response);
}

/** Yes or no to each change the assistant is waiting on, by its id. */
export async function decideAssistant(conversation: string, decisions: Record<string, boolean>): Promise<AssistantResult<AssistantConversation>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/assistant/${encodeURIComponent(conversation)}/decide`, { method: "POST", body: { decisions } });
  return response.ok ? { ok: true, data: response.body as AssistantConversation } : failed(response);
}

export async function deleteConversationAction(id: string): Promise<AssistantResult<null>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/assistant/${encodeURIComponent(id)}`, { method: "DELETE" });
  return response.ok ? { ok: true, data: null } : failed(response);
}
