import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { RefreshControl, Switch, Text, View } from "react-native";

import { Body, Button, Card, Field, Loading, Notice, Row, Screen } from "@/components/ui";
import { api, messageOf } from "@/lib/api";
import { spacing, text, useColors } from "@/lib/theme";
import { useLoaded } from "@/lib/use-loaded";
import { ago } from "@/lib/when";

interface AgentKey {
  id: string;
  name: string;
  writes: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

interface Meta {
  url: string;
  writes: boolean;
  mostDays: number | null;
}

const loadKeys = () => api.get<{ data: AgentKey[]; meta: Meta }>("/_nevela/agent-keys");

/**
 * The keys an AI agent (Claude, ChatGPT, Cursor) connects to the app's MCP server with. A key
 * acts as you and works nowhere else in the app. Made here, its secret is shown once.
 */
export default function Agents() {
  const colors = useColors();
  const keys = useLoaded(loadKeys);
  const [name, setName] = useState("Claude");
  const [writes, setWrites] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (keys.loading) return <Loading />;

  const make = async () => {
    setWorking("make");
    setError(null);
    try {
      const answer = await api.post<{ secret: string }>("/_nevela/agent-keys", { name: name.trim(), writes });
      setMade(answer.secret);
      setCopied(false);
      await keys.reload();
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(null);
    }
  };

  const revoke = async (id: string) => {
    setWorking(id);
    setError(null);
    try {
      await api.delete(`/_nevela/agent-keys/${encodeURIComponent(id)}`);
      await keys.reload();
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(null);
    }
  };

  const all = keys.data?.data ?? [];
  const meta = keys.data?.meta;
  const shown = error ?? keys.error;

  return (
    <Screen edges={["bottom"]} refreshControl={<RefreshControl refreshing={keys.refreshing} onRefresh={keys.refresh} />}>
      {shown ? <Notice>{messageOf(shown)}</Notice> : null}
      <Body muted small>Let an AI agent such as Claude, ChatGPT or Cursor work with your records. It acts as you: it sees what you see, and what it changes is in the activity log under your name.</Body>

      {made && meta ? (
        <Card>
          <View style={{ padding: spacing.lg, gap: spacing.sm }}>
            <Text style={{ color: colors.text, fontSize: text.body, fontWeight: "600" }}>Copy the key now: you won't see it again</Text>
            <Text selectable style={{ color: colors.text, fontSize: text.small, fontFamily: "monospace" }}>
              {made}
            </Text>
            <Button
              variant="secondary"
              label={copied ? "Copied" : "Copy key"}
              onPress={async () => {
                await Clipboard.setStringAsync(made);
                setCopied(true);
              }}
            />
            <Text selectable style={{ color: colors.muted, fontSize: text.small }}>
              The server is at {meta.url}. Add it to your AI app as an MCP server, with the key sent as a bearer token.
            </Text>
          </View>
        </Card>
      ) : null}

      {all.length > 0 ? (
        <Card>
          {all.map((key) => (
            <View key={key.id}>
              <Row
                icon="sparkles-outline"
                label={key.name}
                detail={[key.writes ? "May change records" : "Read only", `last used ${key.lastUsedAt ? ago(key.lastUsedAt) : "never"}`].join(" · ")}
              />
              <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
                <Button variant="secondary" label="Revoke" busy={working === key.id} disabled={working !== null} onPress={() => revoke(key.id)} />
              </View>
            </View>
          ))}
        </Card>
      ) : !shown ? (
        <Body muted small>No agent keys yet.</Body>
      ) : null}

      <Card>
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          <Field label="Name" value={name} onChangeText={setName} maxLength={60} />
          {meta?.writes ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <Text style={{ flex: 1, color: colors.text, fontSize: text.body }}>It may create, change and delete records</Text>
              <Switch accessibilityLabel="It may change records" value={writes} onValueChange={setWrites} />
            </View>
          ) : null}
          {meta?.mostDays ? <Body muted small>{`A key lasts ${meta.mostDays} days, then a new one is needed.`}</Body> : null}
          <Button label="Make a key" busy={working === "make"} disabled={working !== null || name.trim() === ""} onPress={make} />
        </View>
      </Card>
    </Screen>
  );
}
