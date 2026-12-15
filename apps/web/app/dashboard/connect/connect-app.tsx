"use client";

import { useState } from "react";
import { SparklesIcon } from "lucide-react";
import { FormMessage, PrimaryButton, SecondaryButton } from "@/components/auth/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { decideConnectAction, type ConnectDetails, type ConnectRequest } from "./actions";

/** The question: may this app work with your records, as you? Yes sends a one-time code back to it. */
export function ConnectApp({ request, details }: { request: ConnectRequest; details: ConnectDetails }) {
  const confirmed = useConfirm();
  const canWrite = details.asksToWrite && details.writesAllowed;
  const [writes, setWrites] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (approve: boolean) => {
    setPending(true);
    setError(null);
    const result = approve
      ? await confirmed(() => decideConnectAction(request, { approve: true, writes: canWrite && writes }))
      : await decideConnectAction(request, { approve: false, writes: false });
    if (!result.ok) {
      setPending(false);
      return setError(result.error);
    }
    window.location.assign(result.data.redirect);
  };

  return (
    <div className="mx-auto max-w-lg space-y-6 py-8">
      <div className="space-y-2">
        <SparklesIcon className="size-6 text-foreground-muted" />
        <h1 className="text-lg font-semibold">Connect {details.client.name}?</h1>
        <p className="text-sm text-foreground-muted">
          <span className="font-medium text-foreground">{details.client.name}</span> wants to work with your records here, as you: it will see what you see,
          and what it does is in the activity log under your name. Once you say yes, it sends you back to{" "}
          <span className="font-medium text-foreground">{details.redirectHost}</span>.
        </p>
        <p className="text-sm text-foreground-muted">
          An app&apos;s name is only what it says it is. Only connect if you started this from {details.redirectHost}.
        </p>
      </div>
      {canWrite ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={writes} onChange={(event) => setWrites(event.target.checked)} />
          <span>
            Let it change records too
            <span className="block text-xs text-foreground-muted">Left off, it can only read.</span>
          </span>
        </label>
      ) : (
        <p className="text-sm text-foreground-muted">It will only be able to read.</p>
      )}
      <p className="text-xs text-foreground-muted">You can end the connection at any time under Account → AI agents.</p>
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <div className="flex gap-2">
        <PrimaryButton className="w-fit" disabled={pending} onClick={() => answer(true)}>
          Connect
        </PrimaryButton>
        <SecondaryButton className="w-fit" disabled={pending} onClick={() => answer(false)}>
          Don&apos;t connect
        </SecondaryButton>
      </div>
    </div>
  );
}
