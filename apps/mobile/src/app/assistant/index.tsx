import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { RefreshControl } from "react-native";

import { Body, Button, Card, Loading, Notice, Row, Screen } from "@/components/ui";
import { messageOf } from "@/lib/api";
import { loadConversations } from "@/lib/assistant";
import { useAuth } from "@/lib/auth";
import { useLoaded } from "@/lib/use-loaded";
import { ago } from "@/lib/when";

/**
 * The assistant, for staff: their conversations, newest first, and a new one. The same
 * conversations as the dashboard's AI → Assistant, so one begun at a desk carries on here.
 */
export default function Assistant() {
  const { user } = useAuth();
  const list = useLoaded(loadConversations);
  const { reload } = list;
  // Back from a conversation: it may be new, or have a new title, or be gone.
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  if (list.loading) return <Loading />;

  const meta = list.data?.meta;
  const conversations = list.data?.data ?? [];

  return (
    <Screen edges={["bottom"]} refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}>
      {list.error ? <Notice>{messageOf(list.error)}</Notice> : null}
      {meta && !meta.configured ? (
        <Notice>{meta.keyVariable ? `The assistant needs a key: set ${meta.keyVariable} in the API's .env and restart it.` : "The assistant needs its provider set up in config/ai.php."}</Notice>
      ) : null}
      <Body muted small>
        {meta?.writes
          ? "Ask about your records in plain words, or ask it to change them. It works as you, and every change waits for your yes."
          : "Ask about your records in plain words. It works as you, and reads only: changing records is switched off."}
      </Body>

      <Button label="New conversation" icon="add" disabled={meta?.configured === false} onPress={() => router.push("/assistant/new")} />

      {conversations.length > 0 ? (
        <Card>
          {conversations.map((conversation, index) => (
            <Row
              key={conversation.id}
              icon="chatbubble-ellipses-outline"
              label={conversation.title || "Untitled conversation"}
              detail={conversation.updatedAt ? ago(conversation.updatedAt) : null}
              onPress={() => router.push({ pathname: "/assistant/[id]", params: { id: conversation.id } })}
              last={index === conversations.length - 1}
            />
          ))}
        </Card>
      ) : !list.error ? (
        <Body muted small>No conversations yet.</Body>
      ) : null}

      <Card>
        <Row icon="library-outline" label="Knowledge" detail="Documents it searches before answering" onPress={() => router.push("/assistant/knowledge")} />
        <Row icon="reader-outline" label="Instructions" detail="What it's told about your business" onPress={() => router.push("/assistant/instructions")} last={!user?.chat} />
        {user?.chat ? <Row icon="send-outline" label="Chat apps" detail="Ask it from Slack or Telegram too" onPress={() => router.push("/chat-apps")} last /> : null}
      </Card>
    </Screen>
  );
}
