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

/** A message, in a new conversation (null) or a continuing one. Answers with the whole conversation as it now stands. */
export const sendMessage = (conversation: string | null, message: string) =>
  api.post<Conversation>("/_nevela/assistant", { message, ...(conversation ? { conversation } : {}) }, { timeout: TURN_TIMEOUT_MS });

/** Yes or no to every change the assistant is waiting on, by its id: the API takes all of them at once. */
export const decide = (conversation: string, decisions: Record<string, boolean>) =>
  api.post<Conversation>(`/_nevela/assistant/${encodeURIComponent(conversation)}/decide`, { decisions }, { timeout: TURN_TIMEOUT_MS });

export const deleteConversation = (id: string) => api.delete(`/_nevela/assistant/${encodeURIComponent(id)}`);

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
