import Link from "next/link";
import { ArrowRightIcon, BookOpenIcon, PlugIcon, ScrollTextIcon, SparklesIcon, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { requireDashboard } from "@/lib/dashboard";
import { cn } from "@/lib/utils";
import { listAgentKeys } from "../account/agents/actions";
import { listConversations } from "./assistant/actions";
import { loadInstructions } from "./instructions/actions";
import { listKnowledge } from "./knowledge/actions";

export const metadata = { title: "AI" };

type Tone = "good" | "warn" | "off";

interface Tile {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
  status: { text: string; tone: Tone };
}

/**
 * Everything AI in one place: the assistant, connecting AI apps over MCP, and the knowledge
 * base the assistant reads. Each tile says how it stands now, not only what it is.
 */
export default async function AiPage() {
  const { session } = await requireDashboard("/dashboard/ai");
  if (session.user.staff === false) return <p className="text-sm text-muted-foreground">AI is for staff.</p>;
  const [assistant, keys, knowledge, instructions] = await Promise.all([listConversations(), listAgentKeys(), listKnowledge(), loadInstructions()]);

  const tiles: Tile[] = [
    {
      href: "/dashboard/ai/assistant",
      icon: SparklesIcon,
      title: "Assistant",
      description: "Ask about your records in plain words, attach a file, and pick up a conversation where you left it. It asks before changing anything.",
      status: !assistant
        ? { text: "Switched off", tone: "off" }
        : assistant.meta.configured
          ? { text: [assistant.meta.provider, assistant.meta.model].filter(Boolean).join(" · "), tone: "good" }
          : { text: assistant.meta.keyVariable ? `Needs ${assistant.meta.keyVariable}` : "Needs a key", tone: "warn" },
    },
    {
      href: "/dashboard/ai/mcp",
      icon: PlugIcon,
      title: "MCP",
      description: "Connect Claude, ChatGPT or Claude Code to this app. Copy the address, test it, and see what a connection may do.",
      status: !keys
        ? { text: "Switched off", tone: "off" }
        : keys.data.length > 0
          ? { text: `${keys.data.length} connected`, tone: "good" }
          : { text: "Ready to connect", tone: "good" },
    },
    {
      href: "/dashboard/ai/knowledge",
      icon: BookOpenIcon,
      title: "Knowledge",
      description: "What the assistant knows that isn't in a table: upload policies, handbooks and price lists for it to read and answer from.",
      status: !knowledge
        ? { text: "Switched off", tone: "off" }
        : knowledge.data.length > 0
          ? { text: `${knowledge.data.length} ${knowledge.data.length === 1 ? "document" : "documents"}`, tone: "good" }
          : { text: "No documents yet", tone: "off" },
    },
    {
      href: "/dashboard/ai/instructions",
      icon: ScrollTextIcon,
      title: "Instructions",
      description: "What the assistant and connected AI apps are told about your business: currency, house rules, what never to do.",
      status: !instructions
        ? { text: "Switched off", tone: "off" }
        : instructions.text !== "" || instructions.environment !== ""
          ? { text: instructions.updatedBy ? `Set by ${instructions.updatedBy}` : "Set", tone: "good" }
          : { text: "None yet", tone: "off" },
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="AI" description="The assistant, AI apps that connect to this app, what the assistant knows, and what it is told. Pick one." />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-4">
        {tiles.map((tile) => (
          <AiTile key={tile.href} tile={tile} />
        ))}
      </div>
      {session.user.chat === true && (
        <p className="text-sm text-muted-foreground">
          Ask the assistant from Slack or Telegram too:{" "}
          <Link href="/dashboard/account/chat" className="font-medium text-foreground underline-offset-4 hover:underline">
            connect your chat account
          </Link>
          .
        </p>
      )}
    </div>
  );
}

const TONES: Record<Tone, string> = {
  good: "bg-emerald-500",
  warn: "bg-amber-500",
  off: "bg-muted-foreground/40",
};

function AiTile({ tile }: { tile: Tile }) {
  const Icon = tile.icon;
  return (
    <Link
      href={tile.href}
      className="group flex flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-xs transition-colors hover:border-foreground/20 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="inline-flex max-w-[60%] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
          <span className={cn("size-1.5 shrink-0 rounded-full", TONES[tile.status.tone])} aria-hidden />
          <span className="truncate">{tile.status.text}</span>
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1">
        <h2 className="font-semibold">{tile.title}</h2>
        <p className="text-sm text-muted-foreground">{tile.description}</p>
      </div>
      <span className="inline-flex items-center gap-1 text-sm font-medium">
        Open
        <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </span>
    </Link>
  );
}
