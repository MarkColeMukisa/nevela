"use client";

import { useState, useTransition } from "react";
import { CircleCheckIcon, CircleXIcon, PlayIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { checkConnectionAction, type CheckLine, type ConnectionCheck } from "./actions";
import { CopyValue } from "./copy";

/** The server's address with Copy and Test: Test says whether the server answers at it, and whether the model does. */
export function ServerAddress({ url }: { url: string }) {
  return <Checked address={url} />;
}

/** Test alone, for when the MCP server is off: the assistant's model can still be checked. */
export function ModelTest() {
  return <Checked address={null} />;
}

function Checked({ address }: { address: string | null }) {
  const url = address ?? "";
  const [result, setResult] = useState<ConnectionCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0"
      disabled={pending}
      aria-busy={pending}
      onClick={() =>
        start(async () => {
          setError(null);
          const answer = await checkConnectionAction();
          if (answer.ok) setResult(answer.data);
          else {
            setResult(null);
            setError(answer.error);
          }
        })
      }
    >
      {pending ? <Spinner /> : <PlayIcon />}
      {pending ? "Testing" : "Test"}
    </Button>
  );

  return (
    <>
      {address !== null ? (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
          <code className="min-w-0 flex-1 truncate font-mono text-sm" title={url}>
            {url}
          </code>
          <CopyValue value={url} />
          {button}
        </div>
      ) : (
        <div>{button}</div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {result && (
        <ul className="flex flex-col gap-2 rounded-lg border p-3 text-sm" aria-live="polite">
          {address !== null && <Line title="MCP server" line={result.server} />}
          {result.model ? (
            <Line title={`Model${result.model.provider ? ` · ${result.model.provider}${result.model.model ? ` ${result.model.model}` : ""}` : ""}`} line={result.model} />
          ) : (
            <li className="pl-6 text-muted-foreground">The assistant is switched off, so there&apos;s no model to test. AI apps that connect bring their own.</li>
          )}
        </ul>
      )}
    </>
  );
}

function Line({ title, line }: { title: string; line: CheckLine }) {
  const Icon = line.ok ? CircleCheckIcon : CircleXIcon;
  return (
    <li className="flex items-start gap-2">
      <Icon className={line.ok ? "mt-0.5 size-4 shrink-0 text-emerald-600" : "mt-0.5 size-4 shrink-0 text-destructive"} aria-hidden />
      <span className="min-w-0">
        <span className="font-medium">{title}</span>
        <span className="block break-words text-muted-foreground">{line.detail}</span>
      </span>
    </li>
  );
}
