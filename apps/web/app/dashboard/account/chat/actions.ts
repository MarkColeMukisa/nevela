"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** A chat app the assistant can answer in (Laravel's Chat\Chat), and your account on it. */
export interface ChatApp {
  app: "slack" | "telegram";
  label: string;
  /** Whether the app's keys are set, so it is listened to. */
  configured: boolean;
  /** The variables still to set when it isn't. */
  missing: string[];
  /** The bot's handle, where the app has one to name (Telegram). */
  bot: string | null;
  linked: { name: string | null; username: string | null; linkedAt: string | null } | null;
}

export interface ChatAppsMeta {
  channels: boolean;
  writes: boolean;
  /** Whether the assistant's model has its key. */
  configured: boolean;
}

/** A code to send the bot, and a link that sends it for you where the app has one. */
export interface ChatCode {
  code: string;
  url: string | null;
  expiresAt: string;
}

export type ChatResult<T> = { ok: true; data: T } | { ok: false; error: string; confirm?: ConfirmAsked };

/** The chat apps, or null when the assistant isn't in chat apps here (NEVELA_CHAT=false, or not migrated). */
export async function listChatApps(): Promise<{ data: ChatApp[]; meta: ChatAppsMeta } | null> {
  const response = await laravel("_nevela/chat");
  return response.ok ? (response.body as { data: ChatApp[]; meta: ChatAppsMeta }) : null;
}

export async function chatCodeAction(app: ChatApp["app"]): Promise<ChatResult<ChatCode>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/chat/${encodeURIComponent(app)}/code`, { method: "POST" });
  if (!response.ok) {
    // A connected chat account acts as you: Laravel asks you to confirm it's you first.
    const confirm = confirmAskedOf(response);
    return { ok: false, error: accessError(response), ...(confirm ? { confirm } : {}) };
  }
  return { ok: true, data: (response.body as { data: ChatCode }).data };
}

export async function disconnectChatAction(app: ChatApp["app"]): Promise<ChatResult<null>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/chat/${encodeURIComponent(app)}`, { method: "DELETE" });
  if (!response.ok) return { ok: false, error: accessError(response) };
  revalidatePath("/dashboard/account/chat");
  return { ok: true, data: null };
}
