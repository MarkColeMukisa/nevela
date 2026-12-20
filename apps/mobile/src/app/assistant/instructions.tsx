import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";

import { Body, Button, Card, Field, Heading, Loading, Notice, Screen } from "@/components/ui";
import { messageOf } from "@/lib/api";
import { loadInstructions, saveInstructions } from "@/lib/assistant";
import { spacing, text, useColors } from "@/lib/theme";
import { useLoaded } from "@/lib/use-loaded";
import { ago } from "@/lib/when";

/**
 * What the assistant and connected AI apps are told about the business, as the dashboard's
 * AI → Instructions: staff read them, an administrator changes them, after confirming it's them.
 */
export default function Instructions() {
  const colors = useColors();
  const loaded = useLoaded(loadInstructions);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  if (loaded.loading) return <Loading />;

  const instructions = loaded.data?.data;
  const value = draft ?? instructions?.text ?? "";
  const changed = instructions !== undefined && value.trim() !== instructions.text.trim();

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await saveInstructions(value);
      setDraft(null);
      setSaved(true);
      await loaded.reload();
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };

  const shown = error ?? loaded.error;

  return (
    <Screen edges={["bottom"]} refreshControl={<RefreshControl refreshing={loaded.refreshing} onRefresh={loaded.refresh} />}>
      <Body muted small>
        What the assistant and connected AI apps are told about your business, every time: the currency, how you name things, what never to do. Keep it short; it&apos;s read before every answer.
      </Body>
      {shown ? <Notice>{messageOf(shown)}</Notice> : null}
      {saved ? <Notice tone="success">Saved. They&apos;re told this from their next answer.</Notice> : null}

      {instructions ? (
        <>
          <Heading>Your instructions</Heading>
          {instructions.mayChange ? (
            <>
              <Field
                label="Instructions"
                value={value}
                onChangeText={(next) => {
                  setDraft(next);
                  setSaved(false);
                }}
                multiline
                maxLength={instructions.maxCharacters}
                placeholder={"Prices are in UGX.\nA customer is called a member."}
                style={{ minHeight: 160, textAlignVertical: "top" }}
              />
              <Body muted small>
                {value.length.toLocaleString()} of {instructions.maxCharacters.toLocaleString()} characters
              </Body>
              <Button label="Save" busy={saving} disabled={saving || !changed} onPress={save} />
            </>
          ) : instructions.text !== "" ? (
            <Card>
              <Text selectable style={{ color: colors.text, fontSize: text.body, lineHeight: 22, padding: spacing.lg }}>
                {instructions.text}
              </Text>
            </Card>
          ) : (
            <Body muted small>None yet.</Body>
          )}
          <Body muted small>
            {instructions.mayChange ? "Plain sentences, one rule a line. They inform the model; the API still decides what each person may do." : "Only an administrator changes these."}
            {instructions.updatedAt ? ` Last changed${instructions.updatedBy ? ` by ${instructions.updatedBy}` : ""} ${ago(instructions.updatedAt)}.` : ""}
          </Body>

          {instructions.environment !== "" ? (
            <View style={{ gap: spacing.sm }}>
              <Heading>From the server&apos;s settings</Heading>
              <Body muted small>NEVELA_MCP_INSTRUCTIONS in the API&apos;s .env, told first. A developer changes it there.</Body>
              <Card>
                <Text selectable style={{ color: colors.text, fontSize: text.body, lineHeight: 22, padding: spacing.lg }}>
                  {instructions.environment}
                </Text>
              </Card>
            </View>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
