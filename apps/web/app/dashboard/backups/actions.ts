"use server";

import { revalidatePath } from "next/cache";
import { accessError } from "@/lib/access";
import { confirmAskedOf, type ConfirmAsked } from "@/lib/confirm";
import { laravel } from "@/lib/laravel";
import { getSession } from "@/lib/session";

/** The uploaded files a backup includes (Laravel's Backup\Files). */
export interface BackupFiles {
  count: number;
  bytes: number;
  /** Gone from where they were uploaded, and in no backup. */
  missing: number;
  /** Not copied yet: the next backup carries on. */
  waiting: number;
}

/** One copy of the database, as Laravel's Backup\Backups lists it. */
export interface Backup {
  name: string;
  size: number;
  createdAt: string;
  /** Why it was made: scheduled, manual, cli or before-restore. */
  reason: string;
  kind: string;
  /** Null for one without files; missing from an API before 0.60. */
  files?: BackupFiles | null;
}

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";

/** When the automatic backup is made, and how many are kept (Laravel's Backup\Schedule). */
export interface Plan {
  enabled: boolean;
  frequency: Frequency;
  /** "02:00", in `timezone`. */
  time: string;
  /** For weekly: 0 is Sunday. */
  weekday: number;
  /** For monthly: 1 to 28. */
  day: number;
  keep: number;
}

export interface Automatic extends Plan {
  /** The app's timezone, which `time` is in. */
  timezone: string;
  /** The server's clock when it answered. */
  now: string;
  /** When the next one is made, or null when they are off. */
  nextRun: string | null;
  /** One is waiting for the scheduler: none has been made since the latest time the plan names. */
  due: boolean;
  /** When the server's scheduler last ran, or null if never: without it nothing is made on its own. */
  schedulerRanAt: string | null;
  /** How the latest scheduled one went. */
  last: { at: string; ok: boolean; name: string | null; error: string | null } | null;
  /** Set here, rather than coming from the server's NEVELA_BACKUP_* settings. */
  saved: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  /** False until php nevela migrate has made the table it is kept in. */
  mayChange: boolean;
  maxKeep: number;
}

export interface BackupList {
  data: Backup[];
  /** Whether new backups include uploaded files, and are kept in the same place as them. Missing from an API before 0.60. */
  files?: { enabled: boolean; besideUploads: boolean };
  disk: string;
  keep: number;
  /** The time of day it is made ("03:30"), or null when it isn't scheduled. */
  schedule: string | null;
  driver: string;
  /** Why none can be made on this server, or null. */
  problem: string | null;
  /** Whether this app lets an administrator restore from here. */
  mayRestore: boolean;
  /** The schedule. Missing from an API before 0.59. */
  automatic?: Automatic;
}

export type BackupResult<T = null> = { ok: true; data: T } | { ok: false; error: string; confirm?: ConfirmAsked };

/** The backups, or null for someone who isn't an administrator, or an API from before there were backups. */
export async function loadBackups(): Promise<BackupList | null> {
  const response = await laravel("_nevela/backups");
  return response.ok ? (response.body as BackupList) : null;
}

async function send<T>(path: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<BackupResult<T>> {
  if (!(await getSession())) return { ok: false, error: "Sign in to continue." };
  const response = await laravel(path, body === undefined ? { method } : { method, body });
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

export interface Restored {
  restored: string;
  safety: string;
  /** Uploaded files put back, and those that couldn't be. Null when the backup has none. */
  files?: { restored: number; missing: number; paths: string[] } | null;
}

/** Put one back. Every table becomes what it was then, and lost files return; Laravel makes a backup of now first. */
export async function restoreBackupAction(name: string): Promise<BackupResult<Restored>> {
  const result = await send<Restored>(`_nevela/backups/${encodeURIComponent(name)}/restore?confirm=${encodeURIComponent(name)}`, "POST");
  // Every page may show something different now.
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

/** Remove one, for good. */
export async function deleteBackupAction(name: string): Promise<BackupResult<{ removed: string }>> {
  return send(`_nevela/backups/${encodeURIComponent(name)}?confirm=${encodeURIComponent(name)}`, "DELETE");
}

/** Save when the automatic backup is made and how many are kept. Asks the administrator to confirm it's them. */
export async function saveScheduleAction(plan: Plan): Promise<BackupResult<{ automatic: Automatic }>> {
  return send("_nevela/backups/schedule", "PUT", plan);
}
