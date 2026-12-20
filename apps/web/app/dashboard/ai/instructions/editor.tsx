"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { saveInstructionsAction, type AssistantInstructions } from "./actions";

/**
 * The instructions as an administrator writes them, and as other staff read them. Saved after
 * confirming it's them: the text steers every assistant and every connected AI app.
 */
export function InstructionsEditor({ instructions }: { instructions: AssistantInstructions }) {
  const router = useRouter();
  const confirmed = useConfirm();
  const [text, setText] = useState(instructions.text);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = text.trim() !== instructions.text.trim();
  const over = text.length > instructions.maxCharacters;

  const save = async () => {
    setSaving(true);
    setError(null);
    const result = await confirmed(() => saveInstructionsAction(text));
    setSaving(false);
    if (!result.ok) return setError(result.error);
    setText(result.data.text);
    toast.success(result.data.text === "" ? "Instructions cleared." : "Saved. The assistant and AI apps are told this from their next answer.");
    router.refresh();
  };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Your instructions</CardTitle>
          <CardDescription>
            {instructions.mayChange ? "Plain sentences, one rule a line. They are information for the model, not a guarantee: the API still decides what each person may do." : "Only an administrator changes these."}
            {instructions.updatedAt && ` Last changed${instructions.updatedBy ? ` by ${instructions.updatedBy}` : ""} on ${new Date(instructions.updatedAt).toLocaleString()}.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {instructions.mayChange ? (
            <>
              <Textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={8}
                aria-label="Instructions"
                placeholder={"Prices are in UGX.\nA customer is called a member.\nNever delete an order; mark it cancelled."}
                className="min-h-40 field-sizing-content"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className={over ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  {text.length.toLocaleString()} of {instructions.maxCharacters.toLocaleString()} characters
                </span>
                <Button onClick={save} disabled={saving || !changed || over}>
                  {saving && <Spinner />} Save
                </Button>
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </>
          ) : instructions.text !== "" ? (
            <p className="text-sm whitespace-pre-line">{instructions.text}</p>
          ) : (
            <p className="text-sm text-muted-foreground">None yet.</p>
          )}
        </CardContent>
      </Card>

      {instructions.environment !== "" && (
        <Card>
          <CardHeader>
            <CardTitle>From the server&apos;s settings</CardTitle>
            <CardDescription>NEVELA_MCP_INSTRUCTIONS in the API&apos;s .env, told first. A developer changes it there.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-line">{instructions.environment}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
