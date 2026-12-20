import { ChatApps } from "@/components/account/chat-apps";
import { requireSession } from "@/lib/session";
import { listChatApps } from "./actions";

export const metadata = { title: "Chat apps" };

/** Ask the assistant in Slack or Telegram: connect your own account on each. */
export default async function ChatAppsPage() {
  const { user } = await requireSession("/dashboard/account/chat");
  if (user.staff === false) return <p className="text-sm text-foreground-muted">Chat apps are for staff.</p>;
  const apps = await listChatApps();
  if (!apps) {
    return <p className="text-sm text-foreground-muted">The assistant isn&apos;t in chat apps for this app (NEVELA_CHAT=false, or php nevela migrate hasn&apos;t been run).</p>;
  }
  return <ChatApps apps={apps.data} meta={apps.meta} />;
}
