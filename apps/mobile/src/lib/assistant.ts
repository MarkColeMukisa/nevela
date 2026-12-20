import { api } from "@/lib/api";

/**
 * The assistant, as the dashboard has it under AI → Assistant: the same conversations, on the
 * same routes (GET/POST _nevela/assistant). A turn runs whole on the server before it answers,
 * with every tool call the model made, so a message is one request that can take a while.
 */

export interface AssistantMeta {
  configured: boolean;
  provider: string;
  model: string;
  keyVariable: string | null;
  writes: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string | null;
  updatedAt: string | null;
}

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
  result?: string;
  denied?: boolean;
  failed?: boolean;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  files: { name: string; characters: number }[];
  tools: ToolCall[];
  /** The turn used every step it may, maybe short of an answer. */
  stopped: boolean;
  createdAt: string | null;
}

/** A change the assistant asked to make, waiting for the person's yes or no. */
export interface Pending {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  reason: string | null;
}

export interface Conversation {
  id: string;
  title: string | null;
  messages: Message[];
  pending: Pending[];
  meta: AssistantMeta;
}

/** As long as the server lets a turn run (two minutes), and a little more for the phone's connection. */
const TURN_TIMEOUT_MS = 130_000;

export const loadConversations = () => api.get<{ data: ConversationSummary[]; meta: AssistantMeta }>("/_nevela/assistant");

export const loadConversation = (id: string) => api.get<Conversation>(`/_nevela/assistant/${encodeURIComponent(id)}`);

/**
 * A message, in a new conversation (null) or a continuing one, with the text of any files
 * attached (read by the API first: see lib/documents.ts). Answers with the whole conversation as it now stands.
 */
export const sendMessage = (conversation: string | null, message: string, files: { name: string; text: string }[] = []) =>
  api.post<Conversation>("/_nevela/assistant", { message, ...(conversation ? { conversation } : {}), ...(files.length > 0 ? { files } : {}) }, { timeout: TURN_TIMEOUT_MS });

/** Yes or no to every change the assistant is waiting on, by its id: the API takes all of them at once. */
export const decide = (conversation: string, decisions: Record<string, boolean>) =>
  api.post<Conversation>(`/_nevela/assistant/${encodeURIComponent(conversation)}/decide`, { decisions }, { timeout: TURN_TIMEOUT_MS });

export const deleteConversation = (id: string) => api.delete(`/_nevela/assistant/${encodeURIComponent(id)}`);

/** A document in the knowledge base (Laravel's Assistant\Knowledge). Its text stays on the server. */
export interface KnowledgeDocument {
  id: number;
  title: string;
  /** The file's name; null when the text was pasted. */
  source: string | null;
  characters: number;
  createdAt: string | null;
}

/** A passage a search found, as the assistant's search_knowledge tool finds it. */
export interface KnowledgeHit {
  document: string;
  documentId: number;
  position: number;
  text: string;
}

export const loadKnowledge = () => api.get<{ data: KnowledgeDocument[]; meta: { maxCharacters: number } }>("/_nevela/knowledge");

export const addKnowledge = (input: { title: string; text: string; source: string | null }) => api.post<{ data: KnowledgeDocument }>("/_nevela/knowledge", input);

export const removeKnowledge = (id: number) => api.delete(`/_nevela/knowledge/${id}`);

export const searchKnowledge = (question: string) => api.get<{ data: KnowledgeHit[] }>("/_nevela/knowledge/search", { q: question.slice(0, 500) });

/** What the assistant and AI apps are told about the business (Laravel's Assistant\Instructions), as the dashboard's AI → Instructions. */
export interface Instructions {
  /** What an administrator wrote. */
  text: string;
  /** NEVELA_MCP_INSTRUCTIONS from the API's .env: told first, changed only there. */
  environment: string;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Administrators only. */
  mayChange: boolean;
  maxCharacters: number;
}

export const loadInstructions = () => api.get<{ data: Instructions }>("/_nevela/assistant/instructions");

/** Asks the administrator to confirm it's them first (the app's ConfirmProvider does that on its own). */
export const saveInstructions = (text: string) => api.put<{ data: Instructions }>("/_nevela/assistant/instructions", { text });

/** What each tool is called where a person reads it: the dashboard's words (apps/web/app/dashboard/ai/assistant/tool-output.tsx). */
const TOOLS: Record<string, string> = {
  list_resources: "Looked at what the app keeps",
  describe_resource: "Read a resource's fields",
  list_records: "Listed records",
  get_record: "Read a record",
  count_records: "Counted records",
  create_record: "Create a record",
  create_records: "Create records",
  update_record: "Change a record",
  delete_record: "Delete a record",
  run_action: "Run an action",
  search_knowledge: "Searched the knowledge base",
};

export function toolLabel(name: string): string {
  return TOOLS[name] ?? name;
}

/** The tool and what it was about: "Listed records: orders". */
export function toolTitle(call: { name: string; arguments: Record<string, unknown> }): string {
  const resource = call.arguments.resource;
  const query = call.arguments.query;
  return toolLabel(call.name) + (typeof resource === "string" ? `: ${resource}` : typeof query === "string" ? ` for “${query}”` : "");
}

/** The arguments a tool was given, as a person reads them: the JSON text the model sends, unpacked. */
export function readable(args: Record<string, unknown>): string {
  const unpacked = Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (typeof value !== "string") return [key, value];
      try {
        const parsed: unknown = JSON.parse(value);
        return [key, typeof parsed === "object" && parsed !== null ? parsed : value];
      } catch {
        return [key, value];
      }
    }),
  );
  return JSON.stringify(unpacked, null, 2);
}

/** Whether a call didn't do what it was asked: turned down, failed, or refused by the API. */
export function refused(call: ToolCall): boolean {
  return Boolean(call.denied || call.failed || call.result?.startsWith("Error:"));
}
