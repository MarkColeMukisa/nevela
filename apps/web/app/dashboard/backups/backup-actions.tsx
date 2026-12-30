"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackupIcon, DownloadIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm-dialog";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { backUpNowAction, deleteBackupAction, downloadBackupAction, restoreBackupAction } from "./actions";

/** Make a backup now. */
export function BackUpNowButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      disabled={disabled || pending}
      onClick={() =>
        startTransition(async () => {
          const result = await backUpNowAction();
          if (!result.ok) return void toast.error(result.error);
          const { name, files } = result.data.data;
          if (files && files.waiting > 0) toast.warning(`The database is backed up, but ${files.waiting} of ${files.count} uploaded files aren't yet. Back up again to carry on.`, { duration: 15000 });
          else toast.success(`Backed up: ${name}`);
          router.refresh();
        })
      }
    >
      {pending ? <Spinner data-icon="inline-start" /> : <DatabaseBackupIcon data-icon="inline-start" />}
      {pending ? "Backing up…" : "Back up now"}
    </Button>
  );
}

/**
 * Download, restore and remove, for one backup. Each asks the administrator to confirm it's
 * them; restoring also asks for the backup's name to be typed, as it replaces every table.
 */
export function BackupRowActions({ name, mayRestore }: { name: string; mayRestore: boolean }) {
  const router = useRouter();
  const confirmed = useConfirm();
  const [pending, startTransition] = useTransition();
  const [asking, setAsking] = useState<"restore" | "delete" | null>(null);
  const [typed, setTyped] = useState("");

  const download = () =>
    startTransition(async () => {
      const result = await confirmed(() => downloadBackupAction(name));
      if (!result.ok) return void toast.error(result.error);
      // The ticket works once: the browser goes straight there and saves the file.
      window.location.assign(result.data.href);
    });

  const restore = () =>
    startTransition(async () => {
      const result = await confirmed(() => restoreBackupAction(name));
      setAsking(null);
      setTyped("");
      if (!result.ok) return void toast.error(result.error);
      const { restored, safety, files } = result.data;
      toast.success(`Restored ${restored}. The database as it was just before is in ${safety}.${files?.restored ? ` Uploaded files put back: ${files.restored}.` : ""}`, { duration: 15000 });
      if (files?.missing) toast.warning(`Uploaded files that couldn't be put back: ${files.missing}.`, { duration: 15000 });
      router.refresh();
    });

  const remove = () =>
    startTransition(async () => {
      const result = await confirmed(() => deleteBackupAction(name));
      setAsking(null);
      if (!result.ok) return void toast.error(result.error);
      toast.success(`Removed ${name}.`);
      router.refresh();
    });

  return (
    <div className="flex items-center justify-end gap-1">
      <Button variant="ghost" size="icon-sm" disabled={pending} onClick={download} aria-label={`Download the database from ${name}`} title="Download the database">
        {pending && asking === null ? <Spinner /> : <DownloadIcon />}
      </Button>
      {mayRestore && (
        <Button variant="ghost" size="icon-sm" disabled={pending} onClick={() => setAsking("restore")} aria-label={`Restore ${name}`} title="Restore">
          <RotateCcwIcon />
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" disabled={pending} onClick={() => setAsking("delete")} aria-label={`Remove ${name}`} title="Remove">
        <Trash2Icon />
      </Button>

      <AlertDialog open={asking === "restore"} onOpenChange={(open) => !pending && (setAsking(open ? "restore" : null), setTyped(""))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Put this backup back?</AlertDialogTitle>
            <AlertDialogDescription>
              Every table becomes what it was in {name}. Anything added or changed since is replaced, for everyone. Its uploaded files that are
              gone are put back. A backup of the database as it is now is made
              first, so this can be undone the same way. If your account is newer than the backup, you&apos;ll be signed out.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-name">Type the backup&apos;s name to put it back</Label>
            <Input id="restore-name" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={name} autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={restore} disabled={pending || typed.trim() !== name}>
              {pending && <Spinner data-icon="inline-start" />}
              {pending ? "Restoring…" : "Restore"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={asking === "delete"} onOpenChange={(open) => !pending && setAsking(open ? "delete" : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this backup?</AlertDialogTitle>
            <AlertDialogDescription>{name} is removed for good, now. The database itself isn&apos;t changed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
