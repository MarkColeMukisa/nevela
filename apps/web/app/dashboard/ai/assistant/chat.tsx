"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageSquarePlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { deleteConversationAction, type AssistantConversation, type AssistantConversationSummary, type AssistantMeta } from "./actions";
import { Composer } from "./composer";
import { Empty, KeyNeeded, Messages, useAssistant } from "./conversation";

/** The assistant's own page: the person's conversations down the side, one open beside them. */
export function AssistantChat({ conversations, meta, initial }: { conversations: AssistantConversationSummary[]; meta: AssistantMeta; initial: AssistantConversation | null }) {
  const router = useRouter();
  const [seed, setSeed] = useState("");
  const [removeError, setRemoveError] = useState<string | null>(null);
  const state = useAssistant(initial, {
    onStarted: (id) => window.history.replaceState(null, "", `/dashboard/ai/assistant?c=${encodeURIComponent(id)}`),
  });
  const { conversation, asked, busy, error, pending } = state;
  const end = useRef<HTMLDivElement>(null);

  // A block body: scrollIntoView returns a promise in newer browsers, and an effect may only return a clean-up.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [conversation, asked]);

  const send = async (message: string, files: Parameters<typeof state.send>[1]) => {
    const sent = await state.send(message, files);
    // The list down the side: a new conversation, or one moved to the top.
    if (sent) router.refresh();
    return sent;
  };

  const remove = async (id: string) => {
    setRemoveError(null);
    const result = await deleteConversationAction(id);
    if (!result.ok) return setRemoveError(result.error);
    if (conversation?.id === id) router.push("/dashboard/ai/assistant");
    router.refresh();
  };

  const current = conversation?.meta ?? meta;

  return (
    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-4 md:grid-cols-[14rem_minmax(0,1fr)] md:grid-rows-1">
      <aside className="scrollbar-none flex max-h-32 flex-col gap-1 overflow-y-auto md:max-h-none">
        <Button asChild variant="outline" size="sm" className="mb-2 shrink-0 justify-start">
          <Link href="/dashboard/ai/assistant">
            <MessageSquarePlusIcon /> New conversation
          </Link>
        </Button>
        {conversations.map((one) => (
          <div key={one.id} className={cn("group flex items-center gap-1 rounded-md text-sm hover:bg-muted", one.id === conversation?.id && "bg-muted")}>
            <Link href={`/dashboard/ai/assistant?c=${encodeURIComponent(one.id)}`} className="min-w-0 flex-1 truncate px-2 py-1.5">
              {one.title}
            </Link>
            <button type="button" onClick={() => remove(one.id)} aria-label={`Delete "${one.title}"`} className="rounded p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100 focus:opacity-100">
              <Trash2Icon className="size-3.5" />
            </button>
          </div>
        ))}
        {removeError && <p className="px-2 text-xs text-destructive">{removeError}</p>}
      </aside>

      <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border">
        {!current.configured && (
          <div className="p-4 pb-0">
            <KeyNeeded meta={current} />
          </div>
        )}
        <div className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain p-4 [mask-image:linear-gradient(to_bottom,transparent,black_1rem,black_calc(100%-1rem),transparent)]">
          {!conversation && !asked ? <Empty writes={current.writes} onPick={setSeed} /> : <Messages state={state} />}
          <div ref={end} />
        </div>
        {error && <p className="px-4 pb-2 text-sm text-destructive">{error}</p>}
        <Composer
          busy={busy}
          disabled={pending.length > 0 || !current.configured}
          placeholder={pending.length > 0 ? "Answer the change above first" : "Ask the assistant, or attach a file"}
          onSend={send}
          seed={seed}
          onSeedUsed={() => setSeed("")}
        />
      </section>
    </div>
  );
}
