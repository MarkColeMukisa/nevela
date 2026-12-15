"use client";

import { useState } from "react";
import { BotIcon, CheckIcon, CopyIcon, Trash2Icon } from "lucide-react";
import { AuthInput, AuthLabel, FormMessage, PrimaryButton, SecondaryButton } from "@/components/auth/ui";
import { Badge, Section } from "@/components/account/sections";
import { useConfirm } from "@/components/confirm-dialog";
import { makeAgentKeyAction, revokeAgentKeyAction, type AgentKey, type AgentKeysMeta } from "@/app/dashboard/account/agents/actions";

function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <SecondaryButton
      className="w-fit"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }}
    >
      {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      {copied ? "Copied" : label}
    </SecondaryButton>
  );
}

function when(value: string | null): string {
  return value ? new Date(value).toLocaleDateString() : "never";
}

/**
 * Account → AI agents: the keys an AI agent connects to this app's MCP server with. A key
 * acts as you, sees what you see, and works nowhere else in the app.
 */
export function AgentKeys({ initial, meta }: { initial: AgentKey[]; meta: AgentKeysMeta }) {
  const confirmed = useConfirm();
  const [list, setList] = useState(initial);
  const [name, setName] = useState("Claude");
  const [writes, setWrites] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ key: AgentKey; secret: string } | null>(null);

  const make = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    const result = await confirmed(() => makeAgentKeyAction({ name: name.trim(), writes }));
    setPending(false);
    if (!result.ok) return setError(result.error);
    setMade(result.data);
    setList((keys) => [result.data.key, ...keys]);
  };

  const revoke = async (key: AgentKey) => {
    setError(null);
    const result = await revokeAgentKeyAction(key.id);
    if (!result.ok) return setError(result.error);
    setList((keys) => keys.filter((one) => one.id !== key.id));
    if (made?.key.id === key.id) setMade(null);
  };

  const claudeCode = made ? `claude mcp add --transport http ${made.key.name.replace(/[^A-Za-z0-9_-]+/g, "-").toLowerCase() || "app"} ${meta.url} --header "Authorization: Bearer ${made.secret}"` : "";

  return (
    <>
      <Section id="agent-keys" title="AI agents" description="Let an AI agent such as Claude, ChatGPT or Cursor work with your records. It acts as you: it sees what you see, and what it changes is in the activity log under your name.">
        {list.length > 0 ? (
          <ul className="divide-y divide-border rounded-[var(--radius)] border border-border">
            {list.map((key) => (
              <li key={key.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <BotIcon className="size-4 text-foreground-muted" />
                <span className="flex-1">
                  <span className="font-medium">{key.name}</span>
                  <span className="block text-xs text-foreground-muted">
                    Made {when(key.createdAt)}, last used {when(key.lastUsedAt)}
                    {key.expiresAt && `, ends ${when(key.expiresAt)}`}
                  </span>
                </span>
                <Badge on={key.writes}>{key.writes ? "May change records" : "Read only"}</Badge>
                <button type="button" onClick={() => revoke(key)} aria-label={`Revoke ${key.name}`} className="rounded-md p-1.5 text-foreground-muted hover:bg-surface-muted hover:text-danger">
                  <Trash2Icon className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-foreground-muted">No agent keys yet.</p>
        )}

        {made && (
          <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface-muted p-4">
            <p className="text-sm font-medium">Copy the key now: you won&apos;t see it again</p>
            <code className="break-all rounded-md bg-surface px-3 py-2 font-mono text-xs">{made.secret}</code>
            <Copy text={made.secret} label="Copy key" />
            <p className="text-sm text-foreground-muted">
              The server is at <code className="font-mono">{meta.url}</code>. In Claude Code:
            </p>
            <code className="break-all rounded-md bg-surface px-3 py-2 font-mono text-xs">{claudeCode}</code>
            <Copy text={claudeCode} label="Copy command" />
            <p className="text-sm text-foreground-muted">
              Claude, ChatGPT and other apps on the web need the server on a public https address: add it as a custom connector with the key sent as a bearer token.
            </p>
          </div>
        )}

        <form onSubmit={make} className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <AuthLabel htmlFor="agent-key-name">Name</AuthLabel>
            <AuthInput id="agent-key-name" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} required />
          </div>
          {meta.writes && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={writes} onChange={(event) => setWrites(event.target.checked)} />
              It may create, change and delete records
            </label>
          )}
          {meta.mostDays !== null && <p className="text-xs text-foreground-muted">A key lasts {meta.mostDays} days, then a new one is needed.</p>}
          <FormMessage>{error}</FormMessage>
          <PrimaryButton className="w-fit" type="submit" pending={pending}>
            <BotIcon className="size-4" /> Make a key
          </PrimaryButton>
        </form>
      </Section>
    </>
  );
}
