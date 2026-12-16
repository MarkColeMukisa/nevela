import { PageHeader } from "@/components/dashboard/page-header";
import { requireDashboard } from "@/lib/dashboard";
import { listConversations, loadConversation } from "./actions";
import { AssistantChat } from "./chat";

export const metadata = { title: "Assistant" };

/** A turn can take a model many steps; the server actions on this page wait for all of it. */
export const maxDuration = 120;

/**
 * The assistant: ask in plain words, and it reads and changes the app's records as you,
 * through the same API as the rest of the dashboard. Each change waits for your yes.
 */
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { session } = await requireDashboard("/dashboard/ai/assistant");
  const { c } = await searchParams;
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">The assistant is for staff.</p>;
  const list = await listConversations();
  if (!list) return <p className="text-sm text-muted-foreground">The assistant is switched off for this app (NEVELA_ASSISTANT=false).</p>;
  const current = c ? await loadConversation(c) : null;

  return (
    // The window's height less the header (h-14) and main's padding at each size, so the page
    // never scrolls: the conversation scrolls inside its own box instead.
    <div className="flex h-[calc(100svh-5.5rem)] min-h-[28rem] flex-col gap-4 md:h-[calc(100svh-6.5rem)] lg:h-[calc(100svh-7.5rem)]">
      <PageHeader title="Assistant" crumbs={[{ label: "AI", href: "/dashboard/ai" }, { label: "Assistant" }]} description="Ask about your records, or ask for changes. It works as you, and asks before changing anything." />
      <AssistantChat key={current?.id ?? "new"} conversations={list.data} meta={list.meta} initial={current} />
    </div>
  );
}
