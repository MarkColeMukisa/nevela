import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";

import { Body, Button, Card, Loading, Notice, Row, Screen } from "@/components/ui";
import { api, messageOf } from "@/lib/api";
import { spacing, text, useColors } from "@/lib/theme";
import { useLoaded } from "@/lib/use-loaded";

interface ChatApp {
  app: "slack" | "telegram";
  label: string;
  configured: boolean;
  missing: string[];
  /** The bot's handle, where the app has one to name (Telegram). */
  bot: string | null;
  linked: { name: string | null; username: string | null; linkedAt: string | null } | null;
}

interface Code {
  code: string;
  /** Opens the chat app with the code filled in, where the app has such a link (Telegram). */
  url: string | null;
  expiresAt: string;
}

const loadApps = () => api.get<{ data: ChatApp[]; meta: { channels: boolean; writes: boolean } }>("/_nevela/chat");

function who(linked: NonNullable<ChatApp["linked"]>): string {
  if (linked.username) return `@${linked.username.replace(/^@/, "")}`;
  return linked.name ?? "your account";
}

/**
 * The assistant in Slack and Telegram, as the dashboard's Account → Chat apps has it: connect
 * your own chat account with a code (after confirming it's you), or disconnect it. Once
 * connected, the chat app is another way to ask it from the phone.
 */
export default function ChatApps() {
  const colors = useColors();
  const apps = useLoaded(loadApps);
  const [codes, setCodes] = useState<Partial<Record<ChatApp["app"], Code>>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (apps.loading) return <Loading />;

  const connect = async (app: ChatApp["app"]) => {
    setWorking(app);
    setError(null);
    try {
      const answer = await api.post<{ data: Code }>(`/_nevela/chat/${app}/code`);
      setCodes((now) => ({ ...now, [app]: answer.data }));
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(null);
    }
  };

  const disconnect = async (app: ChatApp["app"]) => {
    setWorking(app);
    setError(null);
    try {
      await api.delete(`/_nevela/chat/${app}`);
      setCodes((now) => ({ ...now, [app]: undefined }));
      await apps.reload();
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(null);
    }
  };

  const meta = apps.data?.meta;
  const shown = error ?? apps.error;

  return (
    <Screen edges={["bottom"]} refreshControl={<RefreshControl refreshing={apps.refreshing} onRefresh={apps.refresh} />}>
      {shown ? <Notice>{messageOf(shown)}</Notice> : null}
      <Body muted small>
        {`Ask the assistant from Slack or Telegram, in a direct message${meta?.channels ? " or a channel it's in" : ""}. It acts as you: it sees what you see${meta?.writes ? ", and every change waits for your yes in the chat" : ", and changes nothing"}.`}
      </Body>

      {(apps.data?.data ?? []).map((app) => {
        const code = app.linked ? undefined : codes[app.app];
        const until = code ? new Date(code.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
        return (
          <Card key={app.app}>
            <Row
              icon={app.app === "telegram" ? "paper-plane-outline" : "chatbubbles-outline"}
              label={app.label}
              value={app.linked ? "Connected" : null}
              detail={
                !app.configured
                  ? `Not set up for this app yet: it needs ${app.missing.join(", ")}.`
                  : app.linked
                    ? `Connected as ${who(app.linked)}${app.linked.linkedAt ? ` since ${new Date(app.linked.linkedAt).toLocaleDateString()}` : ""}.`
                    : app.bot
                      ? `Ask ${app.bot} once your account is connected.`
                      : "Ask the app's bot in a direct message once your account is connected."
              }
              last={!app.configured}
            />
            {app.configured ? (
              <View style={{ padding: spacing.lg, gap: spacing.md }}>
                {code ? (
                  <>
                    {code.url ? (
                      <>
                        <Body small>{`Open ${app.label} and press Start: the code is sent for you.`}</Body>
                        <Button
                          label={`Open ${app.label}`}
                          icon="open-outline"
                          onPress={() => Linking.openURL(code.url as string).catch(() => setError(new Error(`${app.label} didn't open. Send the code below to ${app.bot ?? "the bot"} instead.`)))}
                        />
                        <Body muted small>{`Or send ${app.bot ?? "the bot"} this code in a direct message:`}</Body>
                      </>
                    ) : (
                      <Body small>{`Send this code to the app's bot in a direct message in ${app.label}:`}</Body>
                    )}
                    <Text selectable style={{ color: colors.text, fontSize: text.body, fontFamily: "monospace" }}>
                      {code.code}
                    </Text>
                    <View style={{ flexDirection: "row", gap: spacing.sm }}>
                      <View style={{ flex: 1 }}>
                        <Button
                          variant="secondary"
                          label={copied === code.code ? "Copied" : "Copy code"}
                          onPress={async () => {
                            await Clipboard.setStringAsync(code.code);
                            setCopied(code.code);
                          }}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Button variant="secondary" label="I've sent it" onPress={apps.reload} />
                      </View>
                    </View>
                    <Body muted small>{`The code works once, until ${until}.`}</Body>
                  </>
                ) : app.linked ? (
                  <Button variant="secondary" label="Disconnect" busy={working === app.app} disabled={working !== null} onPress={() => disconnect(app.app)} />
                ) : (
                  <Button label="Connect" busy={working === app.app} disabled={working !== null} onPress={() => connect(app.app)} />
                )}
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
