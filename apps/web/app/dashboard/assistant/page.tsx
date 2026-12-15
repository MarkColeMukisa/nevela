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
  const { session } = await requireDashboard("/dashboard/assistant");
  const { c } = await searchParams;
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">The assistant is for staff.</p>;
  const list = await listConversations();
  if (!list) return <p className="text-sm text-muted-foreground">The assistant is switched off for this app (NEVELA_ASSISTANT=false).</p>;
  const current = c ? await loadConversation(c) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Assistant" description="Ask about your records, or ask for changes. It works as you, and asks before changing anything." />
      <AssistantChat key={current?.id ?? "new"} conversations={list.data} meta={list.meta} initial={current} />
    </div>
  );
}
