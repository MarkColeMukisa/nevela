import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";

import { FILE_KINDS } from "@shared/files";

import { Body, Button, Card, Field, Heading, Loading, Notice, Row, Screen } from "@/components/ui";
import { messageOf } from "@/lib/api";
import { addKnowledge, loadKnowledge, removeKnowledge, searchKnowledge, type KnowledgeDocument, type KnowledgeHit } from "@/lib/assistant";
import { pickFiles, readFile, refusedHere } from "@/lib/documents";
import { radius, spacing, text, useColors } from "@/lib/theme";
import { useLoaded } from "@/lib/use-loaded";
import { ago } from "@/lib/when";

/** A size someone can judge: "about 1.2k words" says paragraph or handbook; characters don't. */
function words(characters: number): string {
  const estimate = Math.max(1, Math.round(characters / 6));
  return estimate < 1000 ? `about ${estimate} words` : `about ${(estimate / 1000).toFixed(1)}k words`;
}

/**
 * The knowledge base, as the dashboard's AI → Knowledge has it: the documents the assistant
 * and AI apps search (price lists, policies, a handbook). Add one from a file or by pasting
 * its text, try a search as the assistant would, or remove one.
 */
export default function Knowledge() {
  const colors = useColors();
  const list = useLoaded(loadKnowledge);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [question, setQuestion] = useState("");
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null);
  const [removing, setRemoving] = useState<KnowledgeDocument | null>(null);

  if (list.loading) return <Loading />;

  const documents = list.data?.data ?? [];
  const maxCharacters = list.data?.meta.maxCharacters ?? 0;

  const run = async (what: string, work: () => Promise<string | null>) => {
    setWorking(what);
    setError(null);
    setDone(null);
    try {
      setDone(await work());
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(null);
    }
  };

  const fromFile = () =>
    run("file", async () => {
      const [picked] = await pickFiles();
      if (!picked) return null;
      const refusal = refusedHere(picked);
      if (refusal) throw new Error(refusal);
      const read = await readFile(picked);
      const added = await addKnowledge({ title: read.name.replace(/\.[^./]+$/, ""), text: read.text, source: read.name });
      await list.reload();
      return `Added ${added.data.title}.`;
    });

  const fromPaste = () =>
    run("paste", async () => {
      const added = await addKnowledge({ title: title.trim(), text: body.trim(), source: null });
      setTitle("");
      setBody("");
      setPasting(false);
      await list.reload();
      return `Added ${added.data.title}.`;
    });

  const search = () =>
    run("search", async () => {
      setHits((await searchKnowledge(question.trim())).data);
      return null;
    });

  const remove = (document: KnowledgeDocument) =>
    run("remove", async () => {
      await removeKnowledge(document.id);
      setRemoving(null);
      setHits(null);
      await list.reload();
      return `Removed ${document.title}.`;
    });

  const shown = error ?? list.error;

  return (
    <Screen edges={["bottom"]} refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}>
      <Body muted small>
        What the assistant and connected AI apps look things up in: price lists, policies, a handbook. It searches these before answering from what it knows.
      </Body>
      {shown ? <Notice>{messageOf(shown)}</Notice> : null}
      {done ? <Notice tone="success">{done}</Notice> : null}

      <Button label="Add from a file" icon="document-attach-outline" busy={working === "file"} disabled={working !== null} onPress={fromFile} />
      <Body muted small>
        {FILE_KINDS}, up to {maxCharacters.toLocaleString()} characters of text.
      </Body>

      {pasting ? (
        <Card>
          <View style={{ padding: spacing.lg, gap: spacing.md }}>
            <Field label="Title" value={title} onChangeText={setTitle} maxLength={200} placeholder="Returns policy" />
            <Field label="Text" value={body} onChangeText={setBody} multiline maxLength={maxCharacters || undefined} style={{ minHeight: 140, textAlignVertical: "top" }} />
            <Button label="Add" busy={working === "paste"} disabled={working !== null || title.trim() === "" || body.trim() === ""} onPress={fromPaste} />
            <Button label="Cancel" variant="link" onPress={() => setPasting(false)} />
          </View>
        </Card>
      ) : (
        <Button label="Paste text instead" variant="secondary" icon="clipboard-outline" disabled={working !== null} onPress={() => setPasting(true)} />
      )}

      <Heading>Documents</Heading>
      {documents.length > 0 ? (
        <Card>
          {documents.map((document, index) => (
            <Row
              key={document.id}
              icon="document-text-outline"
              label={document.title}
              detail={[words(document.characters), document.source, document.createdAt ? ago(document.createdAt) : null].filter(Boolean).join(" · ")}
              onPress={() => setRemoving(removing?.id === document.id ? null : document)}
              last={index === documents.length - 1}
            />
          ))}
        </Card>
      ) : !list.error ? (
        <Body muted small>No documents yet.</Body>
      ) : null}
      {removing ? (
        <View style={{ gap: spacing.sm }}>
          <Body small>Remove {removing.title}? The assistant stops finding it straight away.</Body>
          <Button label={`Remove ${removing.title}`} variant="danger" busy={working === "remove"} disabled={working !== null} onPress={() => remove(removing)} />
          <Button label="Keep it" variant="link" onPress={() => setRemoving(null)} />
        </View>
      ) : null}

      {documents.length > 0 ? (
        <>
          <Heading>Try a search</Heading>
          <Field label="Question" value={question} onChangeText={setQuestion} placeholder="How long do refunds take?" returnKeyType="search" onSubmitEditing={() => question.trim() !== "" && search()} />
          <Button label="Search" variant="secondary" icon="search" busy={working === "search"} disabled={working !== null || question.trim() === ""} onPress={search} />
          {hits?.length === 0 ? <Body muted small>Nothing found. The assistant would answer without the knowledge base.</Body> : null}
          {hits?.map((hit) => (
            <View key={`${hit.documentId}-${hit.position}`} style={{ gap: spacing.xs, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md }}>
              <Text style={{ color: colors.muted, fontSize: text.small, fontWeight: "600" }}>{hit.document}</Text>
              <Text selectable style={{ color: colors.text, fontSize: text.small, lineHeight: 18 }}>
                {hit.text}
              </Text>
            </View>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
