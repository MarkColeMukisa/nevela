"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, CopyIcon, MessageCircleIcon, SendIcon, UnlinkIcon } from "lucide-react";
import { FormMessage, PrimaryButton, SecondaryButton } from "@/components/auth/ui";
import { Badge, Section } from "@/components/account/sections";
import { useConfirm } from "@/components/confirm-dialog";
import { chatCodeAction, disconnectChatAction, type ChatApp, type ChatAppsMeta, type ChatCode } from "@/app/dashboard/account/chat/actions";

const ICONS = { slack: MessageCircleIcon, telegram: SendIcon } as const;

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <SecondaryButton
      className="w-fit"
      onClick={async () => {
        await navigator.clipboard.writeText(code);
        setCopied(true);
      }}
    >
      {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      {copied ? "Copied" : "Copy code"}
    </SecondaryButton>
  );
}

function who(linked: NonNullable<ChatApp["linked"]>): string {
  if (linked.username) return `@${linked.username.replace(/^@/, "")}`;
  return linked.name ?? "your account";
}

/** One chat app: set up or not, yours connected or not, and the code that connects it. */
function AppRow({ app }: { app: ChatApp }) {
  const router = useRouter();
  const confirmed = useConfirm();
  const Icon = ICONS[app.app];
  const [code, setCode] = useState<ChatCode | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setPending(true);
    setError(null);
    const result = await confirmed(() => chatCodeAction(app.app));
    setPending(false);
    if (!result.ok) return setError(result.error);
    setCode(result.data);
  };

  const disconnect = async () => {
    setError(null);
    const result = await disconnectChatAction(app.app);
    if (!result.ok) return setError(result.error);
    setCode(null);
    router.refresh();
  };

  const until = code ? new Date(code.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <li className="flex flex-col gap-3 px-4 py-3 text-sm">
      <div className="flex items-center gap-3">
        <Icon className="size-4 shrink-0 text-foreground-muted" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{app.label}</span>
          <span className="block text-xs text-foreground-muted">
            {!app.configured
              ? `Not set up for this app yet: it needs ${app.missing.join(", ")}.`
              : app.linked
                ? `Connected as ${who(app.linked)}${app.linked.linkedAt ? ` since ${new Date(app.linked.linkedAt).toLocaleDateString()}` : ""}.`
                : app.bot
                  ? `Ask ${app.bot} once your account is connected.`
                  : "Ask the app's bot in a direct message once your account is connected."}
          </span>
        </span>
        {app.configured && app.linked && (
          <>
            <Badge on>Connected</Badge>
            <button type="button" onClick={disconnect} aria-label={`Disconnect ${app.label}`} className="rounded-md p-1.5 text-foreground-muted hover:bg-surface-muted hover:text-danger">
              <UnlinkIcon className="size-4" />
            </button>
          </>
        )}
        {app.configured && !app.linked && !code && (
          <PrimaryButton className="w-fit" onClick={connect} pending={pending}>
            Connect
          </PrimaryButton>
        )}
      </div>

      {code && !app.linked && (
        <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface-muted p-4">
          {code.url ? (
            <>
              <p>Open {app.label} and press Start: the code is sent for you.</p>
              <a
                href={code.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 w-fit items-center justify-center gap-2 rounded-[var(--button-radius)] bg-brand px-4 text-[15px] font-medium text-brand-foreground [background-image:var(--brand-gradient,none)] transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <Icon className="size-4" /> Open {app.label}
              </a>
              <p className="text-foreground-muted">Or send {app.bot ?? "the bot"} this code in a direct message:</p>
            </>
          ) : (
            <p>Send this code to the app&apos;s bot in a direct message in {app.label}:</p>
          )}
          <code className="w-fit break-all rounded-md bg-surface px-3 py-2 font-mono text-xs">{code.code}</code>
          <div className="flex flex-wrap items-center gap-2">
            <CopyCode code={code.code} />
            <SecondaryButton className="w-fit" onClick={() => router.refresh()}>
              I&apos;ve sent it
            </SecondaryButton>
          </div>
          <p className="text-xs text-foreground-muted">It works once, until {until}. Never post it in a channel: whoever sends it first is connected as you.</p>
        </div>
      )}
      <FormMessage>{error}</FormMessage>
    </li>
  );
}

/**
 * Account → Chat apps: ask the assistant in Slack or Telegram. Your chat account acts as you
 * once it is connected, with what you may see and do; every change waits for your yes there.
 */
export function ChatApps({ apps, meta }: { apps: ChatApp[]; meta: ChatAppsMeta }) {
  return (
    <Section
      id="chat-apps"
      title="Chat apps"
      description={`Ask the assistant from Slack or Telegram, in a direct message${meta.channels ? " or a channel it's in" : ""}. It acts as you: it sees what you see${meta.writes ? ", and every change waits for your yes in the chat" : ", and changes nothing"}.`}
    >
      {!meta.configured && <p className="text-sm text-foreground-muted">The assistant&apos;s model has no key yet, so it can&apos;t answer anywhere. See AI → MCP to test it.</p>}
      <ul className="divide-y divide-border rounded-[var(--radius)] border border-border">
        {apps.map((app) => (
          <AppRow key={app.app} app={app} />
        ))}
      </ul>
    </Section>
  );
}
