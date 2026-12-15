import { requireSession } from "@/lib/session";
import { connectDetails, type ConnectRequest } from "./actions";
import { ConnectApp } from "./connect-app";

export const metadata = { title: "Connect an AI app" };

/**
 * Where an AI app (claude.ai, ChatGPT, Cursor) sends you to connect to this app's MCP server:
 * Laravel's oauth/authorize hands the browser here, signed in as always, to say yes or no.
 */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const request: ConnectRequest = Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const search = new URLSearchParams(request).toString();
  const { user } = await requireSession(`/dashboard/connect${search ? `?${search}` : ""}`);
  if (user.staff === false) return <p className="text-sm text-foreground-muted">AI agents are for staff.</p>;
  const details = await connectDetails(request);
  if (!details.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-2 py-8">
        <h1 className="text-lg font-semibold">Can&apos;t connect</h1>
        <p className="text-sm text-foreground-muted">{details.error}</p>
      </div>
    );
  }
  return <ConnectApp request={request} details={details.data} />;
}
