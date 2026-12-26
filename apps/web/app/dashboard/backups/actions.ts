"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** One copy of the database, as Laravel's Backup\Backups lists it. */
export interface Backup {
  name: string;
  size: number;
  createdAt: string;
  /** Why it was made: scheduled, manual, cli or before-restore. */
  reason: string;
  kind: string;
}

export interface BackupList {
  data: Backup[];
  disk: string;
  keep: number;
  /** When the nightly one is made ("03:30"), or null when it isn't scheduled. */
  schedule: string | null;
  driver: string;
  /** Why none can be made on this server, or null. */
  problem: string | null;
  /** Whether this app lets an administrator restore from here. */
  mayRestore: boolean;
}

export type BackupResult<T = null> = { ok: true; data: T } | { ok: false; error: string; confirm?: ConfirmAsked };

/** The backups, or null for someone who isn't an administrator, or an API from before there were backups. */
export async function loadBackups(): Promise<BackupList | null> {
  const response = await laravel("_nevela/backups");
  return response.ok ? (response.body as BackupList) : null;
}

async function send<T>(path: string, method: "POST" | "DELETE"): Promise<BackupResult<T>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(path, { method });
  if (!response.ok) {
    // Downloading, restoring and removing ask the administrator to confirm it's them.
    const confirm = confirmAskedOf(response);
    return { ok: false, error: accessError(response), ...(confirm ? { confirm } : {}) };
  }
  revalidatePath("/dashboard/backups");
  return { ok: true, data: response.body as T };
}

/** A backup now. */
export async function backUpNowAction(): Promise<BackupResult<{ data: Backup }>> {
  return send("_nevela/backups", "POST");
}

/**
 * Where to download one from: a ticket for a single GET within five minutes, through the
 * dashboard's /api, which adds the session. The browser goes there and saves the file.
 */
export async function downloadBackupAction(name: string): Promise<BackupResult<{ href: string }>> {
  const result = await send<{ path: string }>(`_nevela/backups/${encodeURIComponent(name)}/download`, "POST");
  return result.ok ? { ok: true, data: { href: `/api/${result.data.path}` } } : result;
}

/** Put one back. Every table becomes what it was then; Laravel makes a backup of now first. */
export async function restoreBackupAction(name: string): Promise<BackupResult<{ restored: string; safety: string }>> {
  const result = await send<{ restored: string; safety: string }>(`_nevela/backups/${encodeURIComponent(name)}/restore?confirm=${encodeURIComponent(name)}`, "POST");
  // Every page may show something different now.
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

/** Remove one, for good. */
export async function deleteBackupAction(name: string): Promise<BackupResult<{ removed: string }>> {
  return send(`_nevela/backups/${encodeURIComponent(name)}?confirm=${encodeURIComponent(name)}`, "DELETE");
}
