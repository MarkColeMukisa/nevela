import { AgentKeys } from "@/components/account/agent-keys";
import { requireSession } from "@/lib/session";
import { listAgentKeys } from "./actions";

export const metadata = { title: "AI agents" };

/** The keys AI agents (Claude, ChatGPT, Cursor) connect to the app's MCP server with. */
export default async function AgentsPage() {
  const { user } = await requireSession("/dashboard/account/agents");
  if (user.staff === false) return <p className="text-sm text-foreground-muted">AI agents are for staff.</p>;
  const keys = await listAgentKeys();
  if (!keys) {
    return <p className="text-sm text-foreground-muted">AI agents are switched off for this app (NEVELA_MCP=false).</p>;
  }
  return <AgentKeys initial={keys.data} meta={keys.meta} />;
}
