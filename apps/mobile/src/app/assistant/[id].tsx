import { Ionicons } from "@expo/vector-icons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { Reply } from "@/components/reply";
import { Body, Button, Loading, Notice } from "@/components/ui";
import { MAX_FILE_CHARACTERS, MAX_FILES, sizeOf } from "@shared/files";

import { ApiError, messageOf, SlowAnswerError } from "@/lib/api";
import { ATTACH_HINT, pickFiles, readFile, refusedHere, type FileText } from "@/lib/documents";
import { decide, deleteConversation, loadConversation, readable, refused, sendMessage, toolTitle, type Conversation, type Message, type Pending, type ToolCall } from "@/lib/assistant";
import { radius, spacing, text, useColors } from "@/lib/theme";

/** How much of a tool's result is shown when opened. The model saw all of it. */
const SHOWN_RESULT = 1500;

/**
 * One conversation with the assistant, or a new one ("/assistant/new"). A message runs the
 * whole turn on the server, tools and all, and the answer is the conversation as it now
 * stands. A change it wants to make waits here for a yes or no; nothing else can be sent until
 * each one has its answer, as on the dashboard.
 */
export default function AssistantConversation() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const fresh = id === "new";
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(!fresh);
  const [draft, setDraft] = useState("");
  // Files to go with the next message: their text, as the API read it.
  const [files, setFiles] = useState<FileText[]>([]);
  const [reading, setReading] = useState(false);
  // What was just sent, shown until the turn's answer replaces it.
  const [sending, setSending] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<unknown>(null);
  const [deleting, setDeleting] = useState<"asking" | "busy" | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (fresh) return;
    let live = true;
    loadConversation(id)
      .then((loaded) => live && setConversation(loaded))
      .catch((caught) => live && setError(caught))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [id, fresh]);

  if (loading) return <Loading />;

  const pending = conversation?.pending ?? [];
  const busy = sending !== null || deciding || reading;
  const blocked = busy || pending.length > 0 || conversation?.meta.configured === false;

  const take = (next: Conversation) => {
    setConversation(next);
    setAnswers({});
    // The address follows the conversation, so going back and forth finds it again.
    if (fresh && next.id) router.setParams({ id: next.id });
  };

  /** Pick files and have the API read them; one it won't read is said, and the rest are kept. */
  const attach = async () => {
    setError(null);
    let picked;
    try {
      picked = await pickFiles({ many: true });
    } catch (caught) {
      return setError(caught);
    }
    if (picked.length === 0) return;
    setReading(true);
    const kept = [...files];
    const problems: string[] = [];
    for (const one of picked) {
      if (kept.length >= MAX_FILES) {
        problems.push(`Up to ${MAX_FILES} files go with one message.`);
        break;
      }
      if (kept.some((file) => file.name === one.name)) continue;
      const refusal = refusedHere(one);
      if (refusal) {
        problems.push(refusal);
        continue;
      }
      try {
        const read = await readFile(one);
        const total = kept.reduce((sum, file) => sum + file.characters, 0) + read.characters;
        if (total > MAX_FILE_CHARACTERS) problems.push(`${read.name} is too long to go with the others. Attach fewer, or a shorter part of it.`);
        else kept.push(read);
      } catch (caught) {
        problems.push(messageOf(caught));
      }
    }
    setFiles(kept);
    setReading(false);
    if (problems.length > 0) setError(new Error(problems.join("\n")));
  };

  const send = async () => {
    const message = draft.trim();
    if (message === "" || blocked) return;
    const attached = files;
    setSending(message);
    setDraft("");
    setFiles([]);
    setError(null);
    try {
      take(await sendMessage(conversation?.id ?? null, message, attached));
    } catch (caught) {
      setError(caught);
      // Too slow to answer: the turn may still have run, so what the server has is shown, not sent again.
      if (caught instanceof SlowAnswerError) {
        if (conversation) loadConversation(conversation.id).then(take).catch(() => undefined);
        return;
      }
      // Not sent: the words and files go back in the box, so nothing is lost.
      setDraft(message);
      setFiles(attached);
      // Waiting on an answer this screen didn't know of (given on the dashboard, say): show it.
      if (caught instanceof ApiError && caught.status === 409 && conversation) loadConversation(conversation.id).then(take).catch(() => undefined);
    } finally {
      setSending(null);
    }
  };

  const answer = async (decisions: Record<string, boolean>) => {
    if (!conversation) return;
    setDeciding(true);
    setError(null);
    try {
      take(await decide(conversation.id, decisions));
    } catch (caught) {
      setError(caught);
    } finally {
      setDeciding(false);
    }
  };

  const remove = async () => {
    if (!conversation) return;
    setDeleting("busy");
    try {
      await deleteConversation(conversation.id);
      router.back();
    } catch (caught) {
      setError(caught);
      setDeleting(null);
    }
  };

  const messages = conversation?.messages ?? [];
  const answered = pending.every((one) => answers[one.id] !== undefined);

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen
        options={{
          title: conversation?.title || "Assistant",
          headerRight: conversation
            ? () => (
                <Pressable accessibilityRole="button" accessibilityLabel="Delete this conversation" hitSlop={10} onPress={() => setDeleting("asking")}>
                  <Ionicons name="trash-outline" size={22} color={colors.muted} />
                </Pressable>
              )
            : undefined,
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 44 : 0}>
        <ScrollView
          ref={scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.thread}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
          {deleting ? (
            <View style={[styles.box, { borderColor: colors.danger }]}>
              <Body>Delete this conversation? It goes from the dashboard too.</Body>
              <View style={styles.pair}>
                <View style={{ flex: 1 }}>
                  <Button variant="secondary" label="Keep it" disabled={deleting === "busy"} onPress={() => setDeleting(null)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button variant="danger" label="Delete" busy={deleting === "busy"} onPress={remove} />
                </View>
              </View>
            </View>
          ) : null}

          {messages.length === 0 && sending === null ? (
            <View style={{ gap: spacing.sm, paddingVertical: spacing.xl }}>
              <Text style={{ color: colors.text, fontSize: text.heading, fontWeight: "700" }}>Ask about your records</Text>
              <Body muted small>For example: how many orders came in this week? Which products are out of stock?</Body>
              {conversation?.meta.writes ? <Body muted small>It can change records too; it asks you first, every time.</Body> : null}
            </View>
          ) : null}

          {messages.map((message) => (message.role === "user" ? <Mine key={message.id} text={message.text} files={message.files} /> : <Theirs key={message.id} message={message} />))}
          {sending !== null ? <Mine text={sending} files={[]} /> : null}
          {busy ? (
            <View style={styles.working}>
              <ActivityIndicator color={colors.muted} />
              <Text style={{ color: colors.muted, fontSize: text.small }}>{deciding ? "Carrying on…" : "Working on it…"}</Text>
            </View>
          ) : null}

          {pending.length > 0 && !busy ? (
            <View style={[styles.box, { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}>
              <Text style={{ color: colors.text, fontSize: text.body, fontWeight: "700" }}>{pending.length === 1 ? "It wants to make a change" : `It wants to make ${pending.length} changes`}</Text>
              {pending.map((one) => (
                <Ask key={one.id} pending={one} answer={pending.length > 1 ? answers[one.id] : undefined} onAnswer={pending.length > 1 ? (yes) => setAnswers((now) => ({ ...now, [one.id]: yes })) : undefined} />
              ))}
              {pending.length === 1 ? (
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <Button variant="secondary" label="No" onPress={() => answer({ [pending[0].id]: false })} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button label="Yes, do it" onPress={() => answer({ [pending[0].id]: true })} />
                  </View>
                </View>
              ) : (
                <Button label={answered ? "Send my answers" : "Answer each one first"} disabled={!answered} onPress={() => answer(answers)} />
              )}
            </View>
          ) : null}

          {error ? <Notice>{messageOf(error)}</Notice> : null}
        </ScrollView>

        {files.length > 0 ? (
          <View style={[styles.attached, { borderTopColor: colors.border, backgroundColor: colors.background }]}>
            {files.map((file) => (
              <View key={file.name} style={[styles.file, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                <Ionicons name="document-text-outline" size={16} color={colors.muted} />
                <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: text.small }}>
                  {file.name} · {sizeOf(file.name, file.text)}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={8} disabled={busy} onPress={() => setFiles(files.filter((other) => other.name !== file.name))}>
                  <Ionicons name="close" size={16} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        <View style={[styles.composer, { borderTopColor: files.length > 0 ? "transparent" : colors.border, backgroundColor: colors.background }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ATTACH_HINT}
            disabled={blocked || files.length >= MAX_FILES}
            onPress={attach}
            hitSlop={6}
            style={({ pressed }) => [styles.attach, (pressed || blocked || files.length >= MAX_FILES) && { opacity: 0.4 }]}>
            {reading ? <ActivityIndicator color={colors.muted} /> : <Ionicons name="attach" size={24} color={colors.muted} />}
          </Pressable>
          <TextInput
            accessibilityLabel="Message"
            value={draft}
            onChangeText={setDraft}
            placeholder={pending.length > 0 ? "Answer the change above first" : "Ask the assistant"}
            placeholderTextColor={colors.muted}
            multiline
            maxLength={4000}
            editable={!busy}
            style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={blocked || draft.trim() === ""}
            onPress={send}
            style={({ pressed }) => [styles.send, { backgroundColor: colors.brand }, (pressed || blocked || draft.trim() === "") && { opacity: 0.4 }]}>
            <Ionicons name="arrow-up" size={20} color={colors.onBrand} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** What the person sent, on the right. */
function Mine({ text: words, files }: { text: string; files: Message["files"] }) {
  const colors = useColors();
  return (
    <View style={[styles.mine, { backgroundColor: colors.brand }]}>
      <Text selectable style={{ color: colors.onBrand, fontSize: text.body, lineHeight: 22 }}>
        {words}
      </Text>
      {files.length > 0 ? <Text style={{ color: colors.onBrand, opacity: 0.75, fontSize: text.small }}>{files.map((file) => `📎 ${file.name}`).join("\n")}</Text> : null}
    </View>
  );
}

/** The assistant's turn: what it looked at or did, then its answer. */
function Theirs({ message }: { message: Message }) {
  const colors = useColors();
  return (
    <View style={{ gap: spacing.sm }}>
      {message.tools.length > 0 ? (
        <View style={[styles.steps, { borderColor: colors.border }]}>
          {message.tools.map((call, index) => (
            <Step key={index} call={call} last={index === message.tools.length - 1} />
          ))}
        </View>
      ) : null}
      {message.text.trim() !== "" ? <Reply>{message.text}</Reply> : null}
      {message.stopped ? <Body muted small>It stopped after as many steps as it may take in one turn. Ask it to carry on.</Body> : null}
    </View>
  );
}

/** One tool call: its title, whether it worked, and what it was given and got back when opened. */
function Step({ call, last }: { call: ToolCall; last: boolean }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const wrong = refused(call);
  const result = call.result ?? "";
  return (
    <View style={!last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((now) => !now)} style={styles.step}>
        <Ionicons name={call.denied ? "close-circle-outline" : wrong ? "alert-circle-outline" : "checkmark-circle-outline"} size={16} color={wrong ? colors.danger : colors.muted} />
        <Text style={{ flex: 1, color: colors.muted, fontSize: text.small }}>
          {toolTitle(call)}
          {call.denied ? " (you said no)" : ""}
        </Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.muted} />
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.xs }}>
          <Code>{readable(call.arguments)}</Code>
          {result !== "" ? <Code>{result.length > SHOWN_RESULT ? `${result.slice(0, SHOWN_RESULT)}…` : result}</Code> : null}
        </View>
      ) : null}
    </View>
  );
}

/** One change waiting on the person: what, why, and with what. With several, a yes or no each. */
function Ask({ pending, answer, onAnswer }: { pending: Pending; answer?: boolean; onAnswer?: (yes: boolean) => void }) {
  const colors = useColors();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={{ color: colors.text, fontSize: text.body, fontWeight: "600" }}>{toolTitle({ name: pending.tool, arguments: pending.arguments })}</Text>
      {pending.reason ? <Body small>{pending.reason}</Body> : null}
      <Code>{readable(pending.arguments)}</Code>
      {onAnswer ? (
        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <Button variant={answer === false ? "primary" : "secondary"} label="No" onPress={() => onAnswer(false)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button variant={answer === true ? "primary" : "secondary"} label="Yes" onPress={() => onAnswer(true)} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Code({ children }: { children: string }) {
  const colors = useColors();
  return (
    <Text selectable style={{ color: colors.text, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 12, lineHeight: 17, backgroundColor: colors.surface, padding: spacing.sm, borderRadius: radius.sm }}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  thread: { flexGrow: 1, padding: spacing.lg, gap: spacing.lg, width: "100%", maxWidth: 640, alignSelf: "center" },
  mine: { alignSelf: "flex-end", maxWidth: "85%", borderRadius: radius.lg, borderBottomRightRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  steps: { borderWidth: 1, borderRadius: radius.md, overflow: "hidden" },
  step: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  working: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  box: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  pair: { flexDirection: "row", gap: spacing.sm },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 44, maxHeight: 140, borderWidth: 1, borderRadius: 22, paddingHorizontal: spacing.lg, paddingTop: 11, paddingBottom: 11, fontSize: text.body },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  attach: { width: 32, height: 44, alignItems: "center", justifyContent: "center" },
  attached: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  file: { flexDirection: "row", alignItems: "center", gap: spacing.sm, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
});
