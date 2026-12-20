import { extensionOf, SERVER_TYPES } from "@shared/files";

/**
 * A file's text, in the browser: a text kind read here, an Excel workbook or a PDF read by
 * Laravel (PUT _nevela/uploads/text, through this app's /api passthrough, which carries the
 * session). Nothing is kept by either: the text comes back to be shown, then sent.
 */
export async function fileText(file: File): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!SERVER_TYPES.includes(extensionOf(file.name))) return { ok: true, text: await file.text() };
  let response: Response;
  try {
    response = await fetch(`/api/_nevela/uploads/text?name=${encodeURIComponent(file.name)}`, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    });
  } catch {
    return { ok: false, error: `${file.name} couldn't be sent to be read. Check the connection and try again.` };
  }
  const body = (await response.json().catch(() => null)) as { data?: { text?: string }; error?: string; message?: string } | null;
  if (response.ok && typeof body?.data?.text === "string") return { ok: true, text: body.data.text };
  return { ok: false, error: body?.error ?? body?.message ?? `${file.name} couldn't be read (${response.status}).` };
}
