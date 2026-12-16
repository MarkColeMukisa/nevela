import Link from "next/link";
import { ArrowRightIcon, KeyRoundIcon, TriangleAlertIcon } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireDashboard } from "@/lib/dashboard";
import { listAgentKeys } from "../../account/agents/actions";
import { CopyValue } from "./copy";
import { ModelTest, ServerAddress } from "./test";

export const metadata = { title: "MCP" };

const crumbs = [{ label: "AI", href: "/dashboard/ai" }, { label: "MCP" }];

/** Whether an address only this machine can reach: claude.ai and ChatGPT connect from the internet. */
function local(address: string): boolean {
  try {
    const host = new URL(address).hostname;
    return host === "localhost" || host === "::1" || host === "[::1]" || host.startsWith("127.") || host.endsWith(".localhost") || host.endsWith(".test");
  } catch {
    return false;
  }
}

/**
 * Everything needed to connect an AI app (Claude, ChatGPT, Claude Code) to this app's MCP
 * server, with nothing to type: the address to paste, where to paste it, and what a
 * connection may do. Signing in from the AI app makes the key; Account → AI agents lists them.
 */
export default async function McpPage() {
  const { session } = await requireDashboard("/dashboard/ai/mcp");
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">Connecting AI apps is for staff.</p>;
  const keys = await listAgentKeys();

  if (!keys) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="MCP" crumbs={crumbs} description="Connect Claude, ChatGPT or another AI app to this app's records." />
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>The MCP server is switched off</AlertTitle>
          <AlertDescription>
            <p>
              Set <code>NEVELA_MCP=true</code> in the API&apos;s <code>.env</code> and restart it to let AI apps connect.
            </p>
          </AlertDescription>
        </Alert>
        <Card>
          <CardHeader>
            <CardTitle>The assistant&apos;s model</CardTitle>
            <CardDescription>The dashboard&apos;s assistant doesn&apos;t need the MCP server. Test asks its model one tiny question and says whether it answered.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ModelTest />
          </CardContent>
        </Card>
      </div>
    );
  }

  const { url, writes, mostDays } = keys.meta;
  const count = keys.data.length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="MCP" crumbs={crumbs} description="Connect Claude, ChatGPT or another AI app to this app's records. It works as the person who connects it, with their permissions." />

      <Card>
        <CardHeader>
          <CardTitle>Server address</CardTitle>
          <CardDescription>Paste this into the AI app as a custom connector. It asks you to sign in here and approve it; there&apos;s no key to copy. Test checks the server answers there and the assistant&apos;s model replies.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ServerAddress url={url} />
          {local(url) && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              <span>
                Only this computer can reach that address, and claude.ai and ChatGPT connect from the internet. Claude Code on this computer works as it is. For the others, put the API behind a tunnel or deploy it, and set <code>NEVELA_MCP_URL</code> (or <code>APP_URL</code>) to the address they reach.
              </span>
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Claude</CardTitle>
            <CardDescription>claude.ai and the Claude apps</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
              <li>Settings → Connectors → Add custom connector.</li>
              <li>Paste the address and add it.</li>
              <li>Connect, sign in here and approve.</li>
            </ol>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>ChatGPT</CardTitle>
            <CardDescription>With developer mode on</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
              <li>Settings → Apps &amp; Connectors → Advanced settings: turn on developer mode.</li>
              <li>Create a connector with the address, signing in with OAuth.</li>
              <li>Sign in here and approve.</li>
            </ol>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Claude Code</CardTitle>
            <CardDescription>In a terminal</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-xs">claude mcp add --transport http app {url}</code>
              <CopyValue value={`claude mcp add --transport http app ${url}`} />
            </div>
            <p className="text-muted-foreground">Then run /mcp in Claude Code to sign in here.</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>What a connection may do</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <ul className="flex flex-col gap-2 text-muted-foreground">
            <li>It sees and does only what the person who connects it may, through the same API and rules as the dashboard, and the activity log names the app.</li>
            <li>
              {writes ? (
                <>When approving, the person chooses whether it may change records or only read them.</>
              ) : (
                <>
                  It can only read: changes are switched off for every connection (<code>NEVELA_MCP_WRITES=false</code>).
                </>
              )}
            </li>
            <li>{mostDays !== null ? `A connection lasts ${mostDays} days, then the app asks to sign in again.` : "A connection lasts until it is revoked."}</li>
          </ul>
          <Link href="/dashboard/account/agents" className="group flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50">
            <KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />
            <span className="flex-1">
              <span className="font-medium">Connected apps and keys</span>
              <span className="block text-muted-foreground">{count === 0 ? "None yet. Revoke any here once there are." : `${count} connected. See when each was last used, or revoke it.`}</span>
            </span>
            <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
