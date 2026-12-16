"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquarePlusIcon, SparklesIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { listConversations, type AssistantMeta } from "./actions";
import { Composer } from "./composer";
import { Empty, KeyNeeded, Messages, useAssistant, type AssistantState } from "./conversation";

/**
 * The assistant from any page: a button in the bottom-right corner that opens it in a panel
 * over the page. The conversation outlives the panel, so closing it mid-answer loses nothing,
 * and "Open in Assistant" carries it to the full page.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState<AssistantMeta | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  // Only after a yes ran a change: refreshing on every answer would re-render the page
  // underneath, and could wipe a half-filled form.
  const state = useAssistant(null, { onChanged: () => router.refresh() });

  // Back where it was, rather than at the top of the page: someone who opened this from the
  // keyboard otherwise tabs from the beginning to find their place.
  const close = () => {
    setOpen(false);
    launcher.current?.focus();
  };

  // Whether it has a key and may change things: asked once, when first opened, not on every page.
  useEffect(() => {
    if (!open || meta || unavailable) return;
    let live = true;
    void listConversations().then((list) => {
      if (!live) return;
      if (list) setMeta(list.meta);
      else setUnavailable(true);
    });
    return () => {
      live = false;
    };
  }, [open, meta, unavailable]);

  // The page has the whole of it already.
  if (pathname === "/dashboard/ai/assistant") return null;

  return (
    <>
      <button
        ref={launcher}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ask the assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Ask the assistant"
        className="fixed right-5 bottom-5 z-40 inline-flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg transition-transform hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none motion-safe:hover:scale-105 motion-safe:active:scale-[0.97] print:hidden"
      >
        {state.busy ? <Spinner className="size-5" /> : <SparklesIcon className="size-6" aria-hidden />}
        {/* Waiting on a yes while the panel is shut: a dot, so it isn't forgotten. */}
        {!open && state.pending.length > 0 && <span className="absolute -top-1 -right-1 size-3 rounded-full bg-amber-500 ring-2 ring-background" aria-hidden />}
      </button>
      {/* Through a portal, so the panel isn't held to the button's stacking context. */}
      {open &&
        createPortal(
          <>
            <div role="presentation" onClick={close} className="fixed inset-0 z-40 bg-black/40" />
            <Panel state={state} meta={meta} unavailable={unavailable} onClose={close} />
          </>,
          document.body,
        )}
    </>
  );
}

function Panel({ state, meta, unavailable, onClose }: { state: AssistantState; meta: AssistantMeta | null; unavailable: boolean; onClose: () => void }) {
  const { conversation, asked, busy, error, pending } = state;
  const [seed, setSeed] = useState("");
  const panel = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const current = conversation?.meta ?? meta;

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conversation, asked]);

  // The page behind stays still while the panel is open, so it shows no scrollbar of its own
  // beside the panel. The bar's width is kept as padding, so nothing behind the scrim jumps.
  useEffect(() => {
    const root = document.documentElement;
    const bar = window.innerWidth - root.clientWidth;
    const was = { overflow: root.style.overflow, padding: document.body.style.paddingRight };
    root.style.overflow = "hidden";
    if (bar > 0) document.body.style.paddingRight = `${bar}px`;
    return () => {
      root.style.overflow = was.overflow;
      document.body.style.paddingRight = was.padding;
    };
  }, []);

  // Escape closes, and Tab stays inside: what aria-modal promises and the scrim implies.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const stops = panel.current?.querySelectorAll<HTMLElement>("textarea:not([disabled]), input:not([type='file']):not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])");
      if (!stops || stops.length === 0) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside ref={panel} role="dialog" aria-modal="true" aria-label="Assistant" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l bg-background shadow-2xl">
      <header className="flex shrink-0 items-center gap-3 border-b px-5 py-3">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <SparklesIcon className="size-4 text-primary" aria-hidden />
          Assistant
        </span>
        <span className="ml-auto flex items-center gap-1">
          {conversation && (
            <>
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={state.reset} disabled={busy}>
                <MessageSquarePlusIcon /> New
              </Button>
              <Button asChild variant="ghost" size="sm" className="h-8 text-xs" onClick={onClose}>
                <Link href={`/dashboard/ai/assistant?c=${encodeURIComponent(conversation.id)}`}>Open in Assistant</Link>
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label="Close">
            <XIcon />
          </Button>
        </span>
      </header>

      <div className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-5 [mask-image:linear-gradient(to_bottom,transparent,black_1rem,black_calc(100%-1rem),transparent)]">
        {unavailable ? (
          <p className="m-auto text-sm text-muted-foreground">The assistant isn&apos;t available just now.</p>
        ) : !current ? (
          <Spinner className="m-auto" />
        ) : (
          <>
            {!current.configured && (
              <div className="mb-4">
                <KeyNeeded meta={current} />
              </div>
            )}
            {!conversation && !asked ? <Empty writes={current.writes} onPick={setSeed} /> : <Messages state={state} />}
          </>
        )}
        <div ref={end} />
      </div>

      {error && <p className="px-5 pb-2 text-sm text-destructive">{error}</p>}
      <Composer
        busy={busy}
        disabled={!current || !current.configured || pending.length > 0}
        placeholder={pending.length > 0 ? "Answer the change above first" : "Ask a question, or attach a file"}
        onSend={state.send}
        seed={seed}
        onSeedUsed={() => setSeed("")}
        autoFocus
      />
    </aside>
  );
}
