import { Platform } from "react-native";

import { FILE_KINDS, MAX_FILES, notTaken } from "@shared/files";

import { api } from "./api";

/**
 * Files for the assistant, picked on the phone: a CSV, an Excel workbook, a PDF, plain text.
 *
 * The phone only picks and sends. Laravel reads every kind (PUT _nevela/uploads/text) and
 * answers with the text: an Excel workbook as CSV, sheet by sheet, and a PDF's words. Text
 * files go the same way, so a file on Android is never read in JavaScript (#134), and an
 * odd encoding is the server's to sort out, as it is on the dashboard.
 */

/** A file chosen on the phone, not yet read. */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
  /** The browser's own file, on the web; a phone has only the uri. */
  file?: File;
}

/** A file's text, as the API read it. */
export interface FileText {
  name: string;
  text: string;
  characters: number;
}

/** Said beside an attach button. */
export const ATTACH_HINT = `Attach ${FILE_KINDS}, up to ${MAX_FILES} files`;

/** Let the person choose files. Resolves to none when they back out. */
export async function pickFiles({ many = false }: { many?: boolean } = {}): Promise<PickedFile[]> {
  // Loaded when it's first wanted: a build made before the picker was added has no native side
  // for it, and an update reaching that build says so here instead of failing as the app opens.
  let DocumentPicker: typeof import("expo-document-picker");
  try {
    DocumentPicker = await import("expo-document-picker");
  } catch {
    throw new Error("Choosing files needs a newer build of this app. Install the latest one, then try again.");
  }
  const chosen = await DocumentPicker.getDocumentAsync({ multiple: many, copyToCacheDirectory: true, type: "*/*" });
  if (chosen.canceled) return [];
  return chosen.assets.map((asset) => ({ uri: asset.uri, name: asset.name, type: asset.mimeType ?? "application/octet-stream", file: asset.file }));
}

/** Why a picked file won't be read, before sending it; null when it will be tried. */
export function refusedHere(picked: PickedFile): string | null {
  return notTaken(picked.name);
}

/** The file's text, read by the API. Throws its refusal ("x.xls is an older kind of spreadsheet…") as an ApiError. */
export async function readFile(picked: PickedFile): Promise<FileText> {
  const path = "/_nevela/uploads/text";
  let answer: { data: FileText };
  if (Platform.OS === "web") {
    const body = picked.file ?? (await (await fetch(picked.uri)).blob());
    answer = await api.upload(path, { body, type: picked.type }, { name: picked.name });
  } else {
    const form = new FormData();
    form.append("_method", "PUT");
    // React Native's own shape for a file in a form; the DOM's FormData types don't know it.
    form.append("file", { uri: picked.uri, name: picked.name, type: picked.type } as unknown as Blob);
    answer = await api.uploadForm(path, form, { name: picked.name });
  }
  return answer.data;
}
