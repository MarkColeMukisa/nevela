"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** A document in the assistant's knowledge base (Laravel's Assistant\Knowledge). Its text stays on the server. */
export interface KnowledgeDocument {
  id: number;
  title: string;
  /** The file's name; null when the text was pasted. */
  source: string | null;
  characters: number;
  createdAt: string | null;
}

/** A passage the search found, as the assistant's search_knowledge tool would find it. */
export interface KnowledgeHit {
  document: string;
  documentId: number;
  position: number;
  text: string;
}

export type KnowledgeResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** The documents, or null when the assistant (and so its knowledge base) is off, or isn't yours. */
export async function listKnowledge(): Promise<{ data: KnowledgeDocument[]; meta: { maxCharacters: number } } | null> {
  const response = await laravel("_nevela/knowledge");
  return response.ok ? (response.body as { data: KnowledgeDocument[]; meta: { maxCharacters: number } }) : null;
}

export async function addKnowledgeAction(input: { title: string; text: string; source: string | null }): Promise<KnowledgeResult<KnowledgeDocument>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel("_nevela/knowledge", { method: "POST", body: input });
  if (!response.ok) return { ok: false, error: accessError(response) };
  revalidatePath("/dashboard/ai", "layout");
  return { ok: true, data: (response.body as { data: KnowledgeDocument }).data };
}

export async function removeKnowledgeAction(id: number): Promise<KnowledgeResult<null>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/knowledge/${id}`, { method: "DELETE" });
  if (!response.ok) return { ok: false, error: accessError(response) };
  revalidatePath("/dashboard/ai", "layout");
  return { ok: true, data: null };
}

export async function searchKnowledgeAction(question: string): Promise<KnowledgeResult<KnowledgeHit[]>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(`_nevela/knowledge/search?q=${encodeURIComponent(question.slice(0, 500))}`);
  if (!response.ok) return { ok: false, error: accessError(response) };
  return { ok: true, data: (response.body as { data: KnowledgeHit[] }).data };
}
