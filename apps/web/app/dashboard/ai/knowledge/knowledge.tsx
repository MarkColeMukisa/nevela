"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileTextIcon, PlusIcon, SearchIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { DOCUMENT_ACCEPT, DOCUMENT_TYPES, readDocument, unreadable } from "@/lib/read-document";
import { addKnowledgeAction, removeKnowledgeAction, searchKnowledgeAction, type KnowledgeDocument, type KnowledgeHit } from "./actions";

/** Under Next's 1 MB for a server action's body, with room for the title and the rest. */
const SEND_BYTES = 990_000;

/** A size someone can judge: "about 1.2k words" says paragraph or handbook; characters don't. */
function words(characters: number): string {
  const estimate = Math.max(1, Math.round(characters / 6));
  return estimate < 1000 ? `about ${estimate} words` : `about ${(estimate / 1000).toFixed(1)}k words`;
}

export function AddDocumentButton({ maxCharacters }: { maxCharacters: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon />
        Add a document
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <AddDocument maxCharacters={maxCharacters} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function AddDocument({ maxCharacters, onDone }: { maxCharacters: number; onDone: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saving, startSaving] = useTransition();
  const picker = useRef<HTMLInputElement>(null);
  // Next takes up to 1 MB through a server action; text that isn't Latin reaches that before the character limit.
  const bytes = useMemo(() => new Blob([JSON.stringify(text)]).size, [text]);
  const tooLong = text.length > maxCharacters || bytes > SEND_BYTES;

  const take = async (file: File | undefined) => {
    if (!file) return;
    const refused = unreadable(file.name);
    if (refused) {
      setTrouble(refused);
      return;
    }
    setReading(true);
    setTrouble(null);
    try {
      const found = await readDocument(file);
      if (found.trim() === "") {
        // Saved, a blank would make the assistant answer as if the document said nothing.
        setTrouble(`${file.name} has no text to read. A scanned document is pictures of words: run it through OCR first, or paste the part that matters.`);
        return;
      }
      setText(found);
      setSource(file.name);
      if (title.trim() === "") setTitle(file.name.replace(/\.[^.]+$/, ""));
    } catch (caught) {
      // A spreadsheet is read by the API, which says why it couldn't; a PDF here, in the browser.
      setTrouble(caught instanceof Error && caught.message.startsWith(file.name) ? caught.message : `${file.name} couldn't be read. If it's a PDF with a password, remove it first.`);
    } finally {
      setReading(false);
    }
  };

  const save = () =>
    startSaving(async () => {
      const result = await addKnowledgeAction({ title: title.trim(), text, source });
      if (!result.ok) {
        setTrouble(result.error);
        return;
      }
      toast.success(`${result.data.title} added. The assistant can read it now.`);
      router.refresh();
      onDone();
    });

  return (
    <DialogContent className="max-h-[calc(100svh-2rem)] overflow-hidden sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Add a document</DialogTitle>
        <DialogDescription>Upload a file or paste text. It&apos;s read here in your browser, so you see what the assistant will get before you save it.</DialogDescription>
      </DialogHeader>

      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="knowledge-title">Title</Label>
          <Input id="knowledge-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Refund policy" maxLength={200} />
        </div>

        <button
          type="button"
          onClick={() => picker.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void take(event.dataTransfer.files[0]);
          }}
          className={`flex items-center gap-3 rounded-lg border border-dashed p-4 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${dragging ? "border-primary bg-muted/50" : ""}`}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">{reading ? <Spinner /> : <UploadIcon className="size-4" aria-hidden />}</span>
          <span className="min-w-0 text-sm">
            <span className="block truncate font-medium">{reading ? "Reading…" : source ? source : "Choose a file, or drop one here"}</span>
            <span className="block text-muted-foreground">{DOCUMENT_TYPES}</span>
          </span>
        </button>
        <input
          ref={picker}
          type="file"
          accept={DOCUMENT_ACCEPT}
          className="hidden"
          onChange={(event) => {
            void take(event.target.files?.[0]);
            event.target.value = "";
          }}
        />

        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor="knowledge-text">Text</Label>
          <Textarea
            id="knowledge-text"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (event.target.value === "") setSource(null);
            }}
            placeholder="Paste the policy, the handbook section, or whatever the assistant should know."
            className="field-sizing-fixed scrollbar-none h-[clamp(6rem,28svh,12rem)] resize-none overscroll-contain font-mono text-xs leading-relaxed"
          />
          <p className={`text-xs ${tooLong ? "text-destructive" : "text-muted-foreground"}`}>
            {text.length === 0
              ? "Nothing yet."
              : tooLong
                ? `${words(text.length)}: longer than one document may be. Split it in two.`
                : `${words(text.length)} to keep.`}
          </p>
        </div>

        {trouble && <p className="text-sm text-destructive">{trouble}</p>}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving || reading || title.trim() === "" || text.trim() === "" || tooLong}>
          {saving && <Spinner />}
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function DocumentList({ documents, maxCharacters }: { documents: KnowledgeDocument[]; maxCharacters: number }) {
  const router = useRouter();
  const [removing, setRemoving] = useState<KnowledgeDocument | null>(null);
  const [pending, start] = useTransition();

  if (documents.length === 0) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileTextIcon />
            </EmptyMedia>
            <EmptyTitle>Nothing here yet</EmptyTitle>
            <EmptyDescription>The assistant already reads your records. This is for everything else: what the policy is, what a status means here, how your team does things.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <AddDocumentButton maxCharacters={maxCharacters} />
          </EmptyContent>
        </Empty>
      </Card>
    );
  }

  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y">
        {documents.map((doc) => (
          <li key={doc.id} className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
              <FileTextIcon className="size-4 text-muted-foreground" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{doc.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {doc.source ?? "Pasted text"} · {words(doc.characters)}
                {doc.createdAt ? ` · added ${new Date(doc.createdAt).toLocaleDateString()}` : ""}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setRemoving(doc)} aria-label={`Remove ${doc.title}`}>
              <Trash2Icon />
              <span className="hidden sm:inline">Remove</span>
            </Button>
          </li>
        ))}
      </ul>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.title}?</AlertDialogTitle>
            <AlertDialogDescription>The assistant stops being able to read it. Nothing else changes, and you can add it again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  if (!removing) return;
                  const result = await removeKnowledgeAction(removing.id);
                  if (!result.ok) toast.error(result.error);
                  else toast.success(`${removing.title} removed.`);
                  setRemoving(null);
                  router.refresh();
                })
              }
            >
              {pending && <Spinner />}
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** The same search the assistant's tool runs: a question that finds nothing here finds nothing there. */
export function TryQuestion() {
  const [question, setQuestion] = useState("");
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const search = () => {
    if (question.trim() === "") return;
    start(async () => {
      const result = await searchKnowledgeAction(question.trim());
      if (result.ok) {
        setHits(result.data);
        setError(null);
      } else setError(result.error);
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Try a question</CardTitle>
        <CardDescription>The search the assistant runs. It matches words, not meaning, so if a question finds nothing here, try the words the document uses.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            search();
          }}
        >
          <Input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="How many days do customers have for a refund?" aria-label="Search the knowledge base" />
          <Button type="submit" variant="outline" disabled={pending || question.trim() === ""}>
            {pending ? <Spinner /> : <SearchIcon />}
            Search
          </Button>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {hits !== null &&
          (hits.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing matched. Try the words the document itself would use.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {hits.slice(0, 3).map((hit) => (
                <li key={`${hit.documentId}-${hit.position}`} className="rounded-lg border bg-muted/30 p-3">
                  <p className="text-xs font-medium text-muted-foreground">{hit.document}</p>
                  <p className="mt-1 line-clamp-4 text-sm break-words whitespace-pre-line">{hit.text}</p>
                </li>
              ))}
            </ul>
          ))}
      </CardContent>
    </Card>
  );
}
