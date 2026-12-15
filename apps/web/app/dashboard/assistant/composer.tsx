"use client";

import { useEffect, useRef, useState } from "react";
import { MicIcon, PaperclipIcon, SendIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { AssistantFile } from "./actions";

/** What the API takes with one message, in all (AssistantController::FILE_CHARACTERS), and in how many files. */
export const MAX_FILE_CHARACTERS = 100_000;
const MAX_FILES = 5;
/** Read as text in the browser. A spreadsheet goes as CSV: save it as one first. */
const TEXT_TYPES = [".csv", ".tsv", ".txt", ".md", ".json", ".log", ".yaml", ".yml", ".xml"];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/** Lines in a CSV or TSV less its header, to say how big it is. */
export function rowsIn(name: string, characters: number, text?: string): string {
  if (text !== undefined && [".csv", ".tsv"].includes(extensionOf(name))) {
    const rows = Math.max(0, text.split(/\r?\n/).filter((line) => line.trim() !== "").length - 1);
    return `${rows.toLocaleString()} row${rows === 1 ? "" : "s"}`;
  }
  return characters >= 1000 ? `${Math.round(characters / 1000)}k characters` : `${characters} characters`;
}

// Dictation, where the browser has it: the Web Speech API, so no upload, no key and no new
// provider, and the words appear while they're said. Chrome and Edge today; elsewhere there's no button.
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Where a message is written: grows with the text, Enter sends and Shift+Enter starts a line,
 * files read as text go along with it, and the microphone writes into it.
 */
export function Composer({
  busy,
  disabled = false,
  placeholder = "Ask a question, or attach a file",
  onSend,
  seed,
  onSeedUsed,
  autoFocus = false,
}: {
  busy: boolean;
  /** Waiting on something else first: an approval, or a key. */
  disabled?: boolean;
  placeholder?: string;
  /** Answers whether the message was taken; when it wasn't, the text stays to try again. */
  onSend: (message: string, files: AssistantFile[]) => Promise<boolean>;
  /** A question chosen from the empty state, dropped into the box to edit. */
  seed?: string;
  onSeedUsed?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<AssistantFile[]>([]);
  const [reading, setReading] = useState(false);
  const [listening, setListening] = useState(false);
  const [trouble, setTrouble] = useState("");
  // Checked in an effect, not during render: the server has no window, and reading one there
  // is a hydration mismatch. State rather than a ref, or the button never appears.
  const [canDictate, setCanDictate] = useState(false);

  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const listener = useRef<Recognition | null>(null);

  useEffect(() => {
    setCanDictate(recognitionClass() !== null);
  }, []);

  // Focus on opening, and again once it can be typed in (a disabled box can't take focus).
  useEffect(() => {
    if (autoFocus && !disabled) box.current?.focus();
  }, [autoFocus, disabled]);

  // Grows with the text to a ceiling, then scrolls: a textarea has no content height in CSS.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [text]);

  useEffect(() => {
    return () => listener.current?.stop();
  }, []);

  // An example lands in the box rather than being sent: the useful version is usually a word different.
  useEffect(() => {
    if (!seed) return;
    setText(seed);
    onSeedUsed?.();
    box.current?.focus();
  }, [seed, onSeedUsed]);

  const send = async () => {
    const message = text.trim();
    if (message === "" || busy || reading || disabled) return;
    const sent = files;
    setText("");
    setFiles([]);
    setTrouble("");
    if (!(await onSend(message, sent))) {
      setText(message);
      setFiles(sent);
    }
  };

  const take = async (chosen: FileList | null) => {
    if (!chosen || chosen.length === 0) return;
    setReading(true);
    setTrouble("");
    const added: AssistantFile[] = [];
    let used = files.reduce((sum, file) => sum + file.text.length, 0);
    for (const file of Array.from(chosen)) {
      const extension = extensionOf(file.name);
      if (extension === ".xlsx" || extension === ".xls") {
        setTrouble(`${file.name} is a spreadsheet: save it as CSV and attach that.`);
        continue;
      }
      if (!TEXT_TYPES.includes(extension)) {
        setTrouble(`${file.name} isn't a kind this reads. CSV and text files.`);
        continue;
      }
      if (files.length + added.length >= MAX_FILES) {
        setTrouble(`Up to ${MAX_FILES} files with one message.`);
        break;
      }
      const content = await file.text();
      if (used + content.length > MAX_FILE_CHARACTERS) {
        setTrouble(`${file.name} is too long to send with a message (${Math.round(MAX_FILE_CHARACTERS / 1000)}k characters in all). For a big file, the resource's own import checks every row before writing any.`);
        continue;
      }
      used += content.length;
      added.push({ name: file.name, text: content });
    }
    setFiles([...files, ...added]);
    setReading(false);
    box.current?.focus();
  };

  const dictate = () => {
    if (listening) {
      listener.current?.stop();
      return;
    }
    const Recognition = recognitionClass();
    if (!Recognition) return;
    const recogniser = new Recognition();
    recogniser.continuous = true;
    recogniser.interimResults = true;
    recogniser.lang = navigator.language || "en-US";
    // Only the final results, added to what's typed: an interim one is replaced by the next.
    recogniser.onresult = (event) => {
      let settled = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) settled += result[0].transcript;
      }
      if (settled.trim() === "") return;
      setText((current) => (current === "" || current.endsWith(" ") ? current : `${current} `) + settled.trim());
    };
    recogniser.onerror = () => {
      setListening(false);
      setTrouble("The microphone couldn't be used. Check the browser's permission for this site.");
    };
    recogniser.onend = () => setListening(false);
    listener.current = recogniser;
    setListening(true);
    recogniser.start();
  };

  return (
    <div className="shrink-0 border-t p-3">
      {files.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li key={file.name + index} className="flex items-center gap-2 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
              <PaperclipIcon className="size-3 shrink-0" aria-hidden />
              <span className="max-w-[12rem] truncate text-foreground">{file.name}</span>
              <span>{rowsIn(file.name, file.text.length, file.text)}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, at) => at !== index))} aria-label={`Remove ${file.name}`} className="rounded hover:text-destructive">
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {trouble && <p className="mb-2 text-xs leading-relaxed text-amber-700 dark:text-amber-500">{trouble}</p>}

      {/* One box holding the text and its controls: the controls belong to the message. */}
      <div className="rounded-xl border bg-background transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
        <textarea
          ref={box}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={1}
          maxLength={4000}
          disabled={disabled}
          aria-label="Your message"
          placeholder={listening ? "Listening" : placeholder}
          className="block max-h-[200px] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm leading-relaxed placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          <input
            ref={picker}
            type="file"
            multiple
            accept={TEXT_TYPES.join(",")}
            onChange={(event) => {
              void take(event.target.files);
              event.target.value = "";
            }}
            className="hidden"
          />
          <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={() => picker.current?.click()} disabled={reading || disabled} aria-label="Attach a file" title="Attach a CSV or text file">
            {reading ? <Spinner /> : <PaperclipIcon />}
          </Button>
          {canDictate && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn("size-8 text-muted-foreground", listening && "bg-destructive/10 text-destructive")}
              onClick={dictate}
              disabled={disabled}
              aria-label={listening ? "Stop dictating" : "Dictate"}
              aria-pressed={listening}
              title="Dictate"
            >
              <MicIcon className={cn(listening && "motion-safe:animate-pulse")} />
            </Button>
          )}
          <span className="ml-1 hidden text-[11px] text-muted-foreground sm:inline">{listening ? "Listening. Say it, then press the microphone again." : "Enter to send, Shift+Enter for a new line"}</span>
          <Button type="button" size="icon" className="ml-auto size-8" onClick={() => void send()} disabled={busy || reading || disabled || text.trim() === ""} aria-label="Send">
            {busy ? <Spinner /> : <SendIcon />}
          </Button>
        </div>
      </div>
    </div>
  );
}
