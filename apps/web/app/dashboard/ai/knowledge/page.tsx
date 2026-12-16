import { PageHeader } from "@/components/dashboard/page-header";
import { requireDashboard } from "@/lib/dashboard";
import { listKnowledge } from "./actions";
import { AddDocumentButton, DocumentList, TryQuestion } from "./knowledge";

export const metadata = { title: "Knowledge" };

/**
 * What the assistant knows that isn't in the records: documents staff add (a refund policy, a
 * handbook, a price list), which it searches when a question needs them.
 */
export default async function KnowledgePage() {
  const { session } = await requireDashboard("/dashboard/ai/knowledge");
  const crumbs = [{ label: "AI", href: "/dashboard/ai" }, { label: "Knowledge" }];
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">The knowledge base is for staff.</p>;
  const knowledge = await listKnowledge();
  if (!knowledge) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Knowledge" crumbs={crumbs} />
        <p className="text-sm text-muted-foreground">The knowledge base comes with the assistant, which is switched off for this app (NEVELA_ASSISTANT=false).</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Knowledge"
        crumbs={crumbs}
        description="What the assistant knows that isn't in a table: policies, handbooks, price lists, your team's words. It searches these when a question needs them."
        actions={knowledge.data.length > 0 ? <AddDocumentButton maxCharacters={knowledge.meta.maxCharacters} /> : undefined}
      />
      <DocumentList documents={knowledge.data} maxCharacters={knowledge.meta.maxCharacters} />
      {knowledge.data.length > 0 && <TryQuestion />}
    </div>
  );
}
