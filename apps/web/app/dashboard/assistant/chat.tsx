"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckIcon, MessageSquarePlusIcon, SendIcon, SparklesIcon, Trash2Icon, XIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  decideAssistant,
  deleteConversationAction,
  sendAssistantMessage,
  type AssistantConversation,
  type AssistantConversationSummary,
  type AssistantMeta,
  type AssistantPending,
  type AssistantToolCall,
} from "./actions";

/** What each tool is called where a person reads it. */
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
};

function toolLabel(name: string): string {
  return TOOLS[name] ?? name;
}

/** The arguments a tool was given, as a person reads them: the JSON text the model sends, unpacked. */
function readable(args: Record<string, unknown>): string {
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

function ToolChips({ tools }: { tools: AssistantToolCall[] }) {
  if (tools.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {tools.map((tool, index) => (
        <span key={index} className={cn("rounded-full border px-2 py-0.5 text-xs text-muted-foreground", tool.denied && "line-through")} title={readable(tool.arguments)}>
          {toolLabel(tool.name)}
          {typeof tool.arguments.resource === "string" ? `: ${tool.arguments.resource}` : ""}
          {tool.denied ? " (turned down)" : tool.failed ? " (failed)" : ""}
        </span>
      ))}
    </div>
  );
}

/** The changes the assistant is waiting on: what each will do, and the person's yes or no. */
function Approvals({ pending, busy, onDecide }: { pending: AssistantPending[]; busy: boolean; onDecide: (decisions: Record<string, boolean>) => void }) {
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(pending.map((one) => [one.id, true])));
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
      <p className="text-sm font-medium">The assistant wants to make {pending.length === 1 ? "a change" : `${pending.length} changes`}. Check before it goes ahead:</p>
      <ul className="mt-3 flex flex-col gap-3">
        {pending.map((one) => (
          <li key={one.id} className="flex gap-3">
            {pending.length > 1 && (
              <Checkbox className="mt-1" checked={chosen[one.id]} onCheckedChange={(value) => setChosen((all) => ({ ...all, [one.id]: value === true }))} aria-label={`Allow: ${toolLabel(one.tool)}`} />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm">{toolLabel(one.tool)}</p>
              <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-2 text-xs">{readable(one.arguments)}</pre>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => onDecide(chosen)}>
          <CheckIcon /> {pending.length === 1 ? "Go ahead" : "Go ahead with those ticked"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(Object.fromEntries(pending.map((one) => [one.id, false])))}>
          <XIcon /> Don&apos;t
        </Button>
      </div>
    </div>
  );
}

export function AssistantChat({ conversations, meta, initial }: { conversations: AssistantConversationSummary[]; meta: AssistantMeta; initial: AssistantConversation | null }) {
  const router = useRouter();
  const [conversation, setConversation] = useState<AssistantConversation | null>(initial);
  const [message, setMessage] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [conversation, asked]);

  const answered = (next: AssistantConversation) => {
    setConversation(next);
    if (!conversation) window.history.replaceState(null, "", `/dashboard/assistant?c=${encodeURIComponent(next.id)}`);
  };

  const send = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = message.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setAsked(text);
    setMessage("");
    const result = await sendAssistantMessage(conversation?.id ?? null, text);
    setBusy(false);
    setAsked(null);
    if (!result.ok) {
      setMessage(text);
      return setError(result.error);
    }
    answered(result.data);
    router.refresh();
  };

  const decide = async (decisions: Record<string, boolean>) => {
    if (!conversation) return;
    setBusy(true);
    setError(null);
    const result = await decideAssistant(conversation.id, decisions);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setConversation(result.data);
  };

  const remove = async (id: string) => {
    const result = await deleteConversationAction(id);
    if (!result.ok) return setError(result.error);
    if (conversation?.id === id) router.push("/dashboard/assistant");
    router.refresh();
  };

  const current = conversation?.meta ?? meta;
  const pending = conversation?.pending ?? [];

  return (
    <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
      <aside className="flex flex-col gap-1">
        <Button asChild variant="outline" size="sm" className="mb-2 justify-start">
          <Link href="/dashboard/assistant">
            <MessageSquarePlusIcon /> New conversation
          </Link>
        </Button>
        {conversations.map((one) => (
          <div key={one.id} className={cn("group flex items-center gap-1 rounded-md text-sm hover:bg-muted", one.id === conversation?.id && "bg-muted")}>
            <Link href={`/dashboard/assistant?c=${encodeURIComponent(one.id)}`} className="min-w-0 flex-1 truncate px-2 py-1.5">
              {one.title}
            </Link>
            <button type="button" onClick={() => remove(one.id)} aria-label={`Delete "${one.title}"`} className="rounded p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100 focus:opacity-100">
              <Trash2Icon className="size-3.5" />
            </button>
          </div>
        ))}
      </aside>

      <section className="flex min-h-[60vh] flex-col rounded-lg border">
        {!current.configured && (
          <Alert className="m-4 w-auto">
            <SparklesIcon />
            <AlertTitle>The assistant needs a key</AlertTitle>
            <AlertDescription>
              {current.keyVariable ? (
                <>
                  Set <code>{current.keyVariable}</code> in the API&apos;s <code>.env</code> and restart it. It uses {current.provider}
                  {current.provider === "groq" ? ", which has a free tier: console.groq.com" : ""}.
                </>
              ) : (
                <>Set up the {current.provider} provider in the API&apos;s config/ai.php.</>
              )}
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {!conversation && !asked && (
            <div className="m-auto max-w-md text-center text-sm text-muted-foreground">
              <SparklesIcon className="mx-auto mb-2 size-6" />
              Ask something like &ldquo;how many orders came in this week?&rdquo; or &ldquo;mark the unpaid ones from March as overdue&rdquo;.
              {current.writes ? " Before it changes anything, it shows you what and waits for your yes." : " It can look, not change anything."}
            </div>
          )}
          {conversation?.messages.map((one) =>
            one.role === "user" ? (
              <div key={one.id} className="ml-auto max-w-[80%] whitespace-pre-wrap rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
                {one.text}
              </div>
            ) : (
              (one.text || one.tools.length > 0) && (
                <div key={one.id} className="max-w-[80%] text-sm">
                  {one.text && <p className="whitespace-pre-wrap">{one.text}</p>}
                  <ToolChips tools={one.tools} />
                </div>
              )
            ),
          )}
          {asked && (
            <>
              <div className="ml-auto max-w-[80%] whitespace-pre-wrap rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">{asked}</div>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner /> Working on it…
              </p>
            </>
          )}
          {pending.length > 0 && <Approvals key={pending.map((one) => one.id).join()} pending={pending} busy={busy} onDecide={decide} />}
          <div ref={end} />
        </div>

        {error && <p className="px-4 pb-2 text-sm text-destructive">{error}</p>}
        <form onSubmit={send} className="flex items-end gap-2 border-t p-3">
          <Textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={pending.length > 0 ? "Answer the change above first" : "Ask the assistant"}
            disabled={busy || pending.length > 0 || !current.configured}
            rows={2}
            maxLength={4000}
            className="min-h-0 resize-none"
          />
          <Button type="submit" size="icon" disabled={busy || pending.length > 0 || !current.configured || !message.trim()} aria-label="Send">
            {busy ? <Spinner /> : <SendIcon />}
          </Button>
        </form>
      </section>
    </div>
  );
}
