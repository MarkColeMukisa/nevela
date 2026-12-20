/**
 * Reading a document to text in the browser, for the knowledge base: what's saved is what the
 * person saw. pdf.js is loaded the first time a PDF is picked, never with the page.
 */

import { fileText } from "./file-text";

const TEXTS = [".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log", ".yaml", ".yml", ".html", ".xml"];
const PDFS = [".pdf"];
/** Read by the API (PUT _nevela/uploads/text), each sheet as CSV. */
const SHEETS = [".xlsx"];

/** What the picker offers and the reader can read: one list, so they can't disagree. */
export const DOCUMENT_ACCEPT = [...PDFS, ...SHEETS, ...TEXTS].join(",");

export const DOCUMENT_TYPES = "PDF, Excel (.xlsx), text, Markdown, CSV and JSON";

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/** Why a file can't be read, or null when it can. A dragged or renamed file skips the picker's filter, so this is checked again. */
export function unreadable(name: string): string | null {
  const extension = extensionOf(name);
  if (PDFS.includes(extension) || SHEETS.includes(extension) || TEXTS.includes(extension)) return null;
  if ([".docx", ".doc", ".odt", ".pages", ".rtf"].includes(extension)) return `${name} is a word-processor file. Save it as PDF, or paste its text.`;
  if ([".xls", ".ods", ".numbers"].includes(extension)) return `${name} is an older or other kind of spreadsheet. Save it as .xlsx or CSV.`;
  return `${name} isn't a kind this can read (${DOCUMENT_TYPES}). Paste its text instead.`;
}

/**
 * The text of a file. Empty when there is none to find, which is an answer, not a failure: a
 * scanned PDF is pictures of words, and the caller says so rather than saving a blank.
 */
export async function readDocument(file: File): Promise<string> {
  const extension = extensionOf(file.name);
  if (SHEETS.includes(extension)) {
    const read = await fileText(file);
    if (!read.ok) throw new Error(read.error);
    return read.text;
  }
  return PDFS.includes(extension) ? readPdf(file) : file.text();
}

async function readPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  // The worker from the same copy as the library, so their versions can't drift apart.
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const content = await (await doc.getPage(number)).getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .trim();
    if (text !== "") pages.push(text);
  }
  await task.destroy(); // lets the worker go
  return pages.join("\n\n");
}
