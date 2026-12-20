import { PageHeader } from "@/components/dashboard/page-header";
import { requireDashboard } from "@/lib/dashboard";
import { loadInstructions } from "./actions";
import { InstructionsEditor } from "./editor";

export const metadata = { title: "Instructions" };

/**
 * What the assistant and every connected AI app are told about the business, beyond what the
 * app says itself. Staff read them; an administrator changes them, after confirming it's them.
 */
export default async function InstructionsPage() {
  const { session } = await requireDashboard("/dashboard/ai/instructions");
  const crumbs = [{ label: "AI", href: "/dashboard/ai" }, { label: "Instructions" }];
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">The assistant is for staff.</p>;
  const instructions = await loadInstructions();
  if (!instructions) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Instructions" crumbs={crumbs} />
        <p className="text-sm text-muted-foreground">Instructions are for the assistant and AI apps, and both are switched off for this app (NEVELA_ASSISTANT and NEVELA_MCP are false).</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Instructions"
        crumbs={crumbs}
        description="What the assistant and connected AI apps are told about your business, every time: the currency, how you name things, what never to do. Keep it short; it's read before every answer."
      />
      <InstructionsEditor instructions={instructions} />
    </div>
  );
}
