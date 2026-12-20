/**
 * Files for the assistant, the same on the dashboard and the phone: what can go with a message
 * and into the knowledge base, and how much. The API holds the same numbers
 * (AssistantController::FILES and FILE_CHARACTERS, Assistant\FileText, Assistant\Knowledge).
 */

/** Files with one message, and the characters of text in them all. */
export const MAX_FILES = 5;
export const MAX_FILE_CHARACTERS = 100_000;

/** Read as they are, on the device. */
export const TEXT_TYPES = [".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log", ".yaml", ".yml", ".html", ".xml"];

/** Read on the server (PUT _nevela/uploads/text): an Excel workbook, each sheet as CSV, and a PDF's words. */
export const SERVER_TYPES = [".xlsx", ".pdf"];

/** Every kind the assistant takes, for a file picker. */
export const FILE_TYPES = [...TEXT_TYPES, ...SERVER_TYPES];

/** Said wherever a picker is. */
export const FILE_KINDS = "PDF, Excel (.xlsx), CSV and text";

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/** Why a file isn't taken, or null when it is. The server says the same of what reaches it. */
export function notTaken(name: string): string | null {
  const extension = extensionOf(name);
  if (FILE_TYPES.includes(extension)) return null;
  if ([".xls", ".ods", ".numbers"].includes(extension)) return `${name} is an older or other kind of spreadsheet. Save it as .xlsx or CSV.`;
  if ([".docx", ".doc", ".odt", ".pages", ".rtf"].includes(extension)) return `${name} is a word-processor file. Save it as PDF, or paste its text.`;
  return `${name} isn't a kind this reads (${FILE_KINDS}).`;
}

/** Lines in a CSV less its header, to say how big it is; otherwise its characters. */
export function sizeOf(name: string, text: string): string {
  const extension = extensionOf(name);
  if ([".csv", ".tsv", ".xlsx"].includes(extension)) {
    const rows = Math.max(0, text.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("Sheet: ")).length - 1);
    return `${rows.toLocaleString()} row${rows === 1 ? "" : "s"}`;
  }
  return text.length >= 1000 ? `${Math.round(text.length / 1000)}k characters` : `${text.length} characters`;
}
