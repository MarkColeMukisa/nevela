"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** What the assistant and AI agents are told about the business (Laravel's Assistant\Instructions). */
export interface AssistantInstructions {
  /** What an administrator wrote here. */
  text: string;
  /** NEVELA_MCP_INSTRUCTIONS from the API's .env: told first, changed only there. */
  environment: string;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Administrators only. */
  mayChange: boolean;
  maxCharacters: number;
}

export type InstructionsResult = { ok: true; data: AssistantInstructions } | { ok: false; error: string; confirm?: ConfirmAsked };

/** The instructions, or null when the assistant is off or isn't theirs. */
export async function loadInstructions(): Promise<AssistantInstructions | null> {
  const response = await laravel("_nevela/assistant/instructions");
  return response.ok ? (response.body as { data: AssistantInstructions }).data : null;
}

export async function saveInstructionsAction(text: string): Promise<InstructionsResult> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel("_nevela/assistant/instructions", { method: "PUT", body: { text } });
  if (!response.ok) {
    // They steer every assistant and agent: Laravel asks the administrator to confirm it's them.
    const confirm = confirmAskedOf(response);
    return { ok: false, error: accessError(response), ...(confirm ? { confirm } : {}) };
  }
  revalidatePath("/dashboard/ai/instructions");
  revalidatePath("/dashboard/ai");
  return { ok: true, data: (response.body as { data: AssistantInstructions }).data };
}
