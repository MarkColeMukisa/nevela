"use client";

/**
 * Everything the assistant page and the quick-chat panel share: the turn-taking, the messages,
 * the changes waiting for a yes, and what's shown before the first question. One of each, so
 * the two never draw a conversation differently.
 */

import { useState } from "react";
import { AlertTriangleIcon, CheckIcon, PaperclipIcon, SparklesIcon, XIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { decideAssistant, sendAssistantMessage, type AssistantConversation, type AssistantFile, type AssistantMeta, type AssistantPending } from "./actions";
import { rowsIn } from "./composer";
import { Markdown } from "./markdown";
import { readable, refused, toolLabel, ToolOutputs } from "./tool-output";

/**
 * Questions worth putting in front of someone who hasn't used it: about their data, not about
 * the assistant. "What can you do" is what an empty box invites, and the least useful answer.
 */
export const EXAMPLES = ["How many records were created this week?", "Show me the most recent ones", "Which resources can you see?"];

/** One conversation's turns: what was asked, the answer, and the changes waiting on the person. */
export function useAssistant(initial: AssistantConversation | null, { onStarted, onChanged }: { onStarted?: (id: string) => void; onChanged?: () => void } = {}) {
  const [conversation, setConversation] = useState<AssistantConversation | null>(initial);
  const [asked, setAsked] = useState<{ message: string; files: AssistantFile[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (message: string, files: AssistantFile[]): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setAsked({ message, files });
    const result = await sendAssistantMessage(conversation?.id ?? null, message, files);
    setBusy(false);
    setAsked(null);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    if (!conversation) onStarted?.(result.data.id);
    setConversation(result.data);
    return true;
  };

  const decide = async (decisions: Record<string, boolean>) => {
    if (!conversation || busy) return;
    setBusy(true);
    setError(null);
    const result = await decideAssistant(conversation.id, decisions);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setConversation(result.data);
    // A yes ran a change: whatever page is open may now show something out of date.
    if (Object.values(decisions).some(Boolean)) onChanged?.();
  };

  const reset = () => {
    setConversation(null);
    setAsked(null);
    setError(null);
  };

  return { conversation, asked, busy, error, send, decide, reset, pending: conversation?.pending ?? [] };
}

export type AssistantState = ReturnType<typeof useAssistant>;

/** The messages, the one being worked on, and the changes waiting for a yes. */
export function Messages({ state }: { state: AssistantState }) {
  const { conversation, asked, busy, pending, decide } = state;
  return (
    <div className="flex flex-col gap-6">
      {conversation?.messages.map((one) =>
        one.role === "user" ? (
          <Question key={one.id} text={one.text} files={one.files.map((file) => ({ name: file.name, size: rowsIn(file.name, file.characters) }))} />
        ) : (
          (one.text || one.tools.length > 0) && (
            <div key={one.id} className="flex flex-col gap-3">
              <ToolOutputs tools={one.tools} />
              {one.text && <Markdown text={one.text} />}
              <Refused count={one.tools.filter((call) => !call.denied && refused(call)).length} />
              {one.stopped && <p className="text-xs leading-relaxed text-muted-foreground">It stopped after its step limit, so this may be part of an answer. Try asking for one thing at a time.</p>}
            </div>
          )
        ),
      )}
      {asked && (
        <>
          <Question text={asked.message} files={asked.files.map((file) => ({ name: file.name, size: rowsIn(file.name, file.text.length, file.text) }))} />
          <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Spinner /> Reading your data…
          </p>
        </>
      )}
      {pending.length > 0 && <Approvals key={pending.map((one) => one.id).join()} pending={pending} busy={busy} onDecide={decide} />}
    </div>
  );
}

function Question({ text, files }: { text: string; files: { name: string; size: string }[] }) {
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
      <p className="w-fit whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">{text}</p>
      {files.length > 0 && (
        <ul className="flex flex-wrap justify-end gap-1.5">
          {files.map((file, index) => (
            <li key={index} className="flex max-w-[16rem] items-center gap-1.5 rounded-lg border px-2 py-1 text-xs text-muted-foreground">
              <PaperclipIcon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{file.name}</span>
              <span className="shrink-0">{file.size}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Counted from the tools' results, not taken from the answer: asked to make ten records against
 * an API that refused ten times, a model will still say it made ten.
 */
function Refused({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm leading-relaxed text-muted-foreground">
      <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden />
      <span>{count === 1 ? "One step was refused, so this answer may describe something that didn't happen." : `${count} steps were refused, so this answer may describe things that didn't happen.`}</span>
    </p>
  );
}

/** The changes the assistant is waiting on: what each will do, and the person's yes or no. */
export function Approvals({ pending, busy, onDecide }: { pending: AssistantPending[]; busy: boolean; onDecide: (decisions: Record<string, boolean>) => void }) {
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
              <pre className="mt-1 rounded-md bg-muted p-2 text-xs break-words whitespace-pre-wrap">{readable(one.arguments)}</pre>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => onDecide(chosen)}>
          {busy ? <Spinner /> : <CheckIcon />} {pending.length === 1 ? "Go ahead" : "Go ahead with those ticked"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(Object.fromEntries(pending.map((one) => [one.id, false])))}>
          <XIcon /> Don&apos;t
        </Button>
      </div>
    </div>
  );
}

/** Before the first question: what it is, what it may do, and a few questions to start from. */
export function Empty({ writes, onPick }: { writes: boolean; onPick: (question: string) => void }) {
  return (
    <div className="m-auto max-w-sm pt-6 text-center">
      <SparklesIcon className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <p className="mt-3 text-sm font-medium">Ask about your data</p>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Answers come from this app, not the model&apos;s memory, and only from what you may see.</p>
      {/* What it may do, said before somebody asks for the other thing. */}
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {writes ? "It can change things here, and shows you each change and waits for your yes first." : "It can read. It can't change anything."}
      </p>
      <div className="mt-5 flex flex-col gap-2">
        {EXAMPLES.map((example) => (
          <button key={example} type="button" onClick={() => onPick(example)} className="rounded-lg border px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground">
            {example}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Where no key is set: which variable, and where. Never the key. */
export function KeyNeeded({ meta }: { meta: AssistantMeta }) {
  if (meta.configured) return null;
  return (
    <Alert>
      <SparklesIcon />
      <AlertTitle>The assistant needs a key</AlertTitle>
      <AlertDescription>
        {meta.keyVariable ? (
          <>
            Set <code>{meta.keyVariable}</code> in the API&apos;s <code>.env</code> and restart it. It uses {meta.provider}
            {meta.provider === "groq" ? ", which has a free tier: console.groq.com" : ""}.
          </>
        ) : (
          <>Set up the {meta.provider} provider in the API&apos;s config/ai.php.</>
        )}
      </AlertDescription>
    </Alert>
  );
}
