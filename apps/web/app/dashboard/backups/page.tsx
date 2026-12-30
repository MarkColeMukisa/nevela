import { redirect } from "next/navigation";
import { DatabaseIcon } from "lucide-react";
import { LocalTime } from "@/components/dashboard/local-time";
import { PageHeader } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { dashboardSession } from "@/lib/dashboard";
import { loadBackups } from "./actions";
import { BackUpNowButton, BackupRowActions } from "./backup-actions";
import { ScheduleCard } from "./schedule-card";

export const metadata = { title: "Backups" };

const REASONS: Record<string, string> = {
  scheduled: "Scheduled",
  manual: "From here",
  cli: "From the server",
  "before-restore": "Before a restore",
};

function size(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

function files(count: number): string {
  return `${count.toLocaleString("en")} ${count === 1 ? "file" : "files"}`;
}

/**
 * Copies of the whole database and the uploaded files: made on the schedule set here, or now; downloaded, put back or removed.
 * For administrators, since a backup is everything. Laravel says which there are and does
 * the work (Backup\Backups); downloading, restoring and removing ask them to confirm it's them.
 */
export default async function BackupsPage() {
  const { session, isAdmin } = await dashboardSession();
  if (!session) redirect("/sign-in?next=%2Fdashboard%2Fbackups");
  if (!isAdmin) redirect("/dashboard?error=forbidden");
  const backups = await loadBackups();
  const crumbs = [{ label: "Dashboard", href: "/dashboard" }, { label: "Backups" }];

  if (!backups) {
    return (
      <>
        <PageHeader title="Backups" crumbs={crumbs} />
        <Empty className="rounded-xl border border-dashed">
          <EmptyHeader>
            <EmptyTitle>This app has no backups yet</EmptyTitle>
            <EmptyDescription>
              Its Laravel side is from before Nevela made them. Run <code>nevela upgrade</code>.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    );
  }

  const automatic = backups.automatic;
  const withFiles = backups.files?.enabled ?? false;
  const total = backups.data.reduce((sum, backup) => sum + backup.size, 0);
  return (
    <>
      <PageHeader
        title="Backups"
        description={`Copies of the whole database${withFiles ? " and the uploaded files" : ""}, on a schedule you set or when you ask. Kept on the ${backups.disk} disk. On the server: php nevela backup.`}
        crumbs={crumbs}
        actions={<BackUpNowButton disabled={backups.problem !== null} />}
      />

      {backups.problem && (
        <Alert variant="destructive">
          <AlertTitle>No backups can be made on this server</AlertTitle>
          <AlertDescription>{backups.problem}</AlertDescription>
        </Alert>
      )}

      {withFiles && backups.files?.besideUploads && (
        <p className="text-sm text-muted-foreground">
          Backups are kept in the same place as the uploaded files, so losing it would lose both. Give them a bucket of their own with <code>NEVELA_BACKUP_DISK</code>.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        {automatic ? (
          <ScheduleCard automatic={automatic} held={backups.data.length} />
        ) : (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {backups.schedule ? `Made each night at ${backups.schedule} (the server's time).` : "Made only when you ask."} Run <code>nevela upgrade</code> to set the schedule here.
          </p>
        )}

        <Card>
          <CardHeader className="border-b">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <DatabaseIcon className="size-5" aria-hidden="true" />
              </span>
              <div className="flex flex-col gap-1">
                <CardTitle>Snapshots</CardTitle>
                <CardDescription>
                  {backups.data.length} of {backups.keep} kept{backups.data.length > 0 ? ` · ${size(total)}` : ""}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className={backups.data.length === 0 ? "" : "px-0"}>
            {backups.data.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <DatabaseIcon />
                  </EmptyMedia>
                  <EmptyTitle>No snapshots yet</EmptyTitle>
                  <EmptyDescription>
                    {automatic?.enabled ? "The first scheduled one is made at the next run. Back up now makes one straight away." : "Back up now makes one straight away."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="divide-y">
                {backups.data.map((backup) => (
                  <li key={backup.name} className="flex items-center gap-3 px-6 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">
                          <LocalTime value={backup.createdAt} />
                        </span>
                        <Badge variant={backup.reason === "before-restore" ? "secondary" : "outline"}>{REASONS[backup.reason] ?? backup.reason}</Badge>
                      </div>
                      <span className="truncate font-mono text-xs text-muted-foreground" title={backup.name}>
                        {backup.name} · {size(backup.size)}
                      </span>
                      {backup.files !== undefined && (
                        <span className="text-xs text-muted-foreground">
                          {backup.files === null ? "Database only" : `With ${files(backup.files.count)} · ${size(backup.files.bytes)}`}
                          {backup.files && backup.files.waiting > 0 && <span className="text-destructive"> · {backup.files.waiting} not copied yet</span>}
                          {backup.files && backup.files.missing > 0 && <span className="text-destructive"> · {backup.files.missing} already gone</span>}
                        </span>
                      )}
                    </div>
                    <BackupRowActions name={backup.name} mayRestore={backups.mayRestore} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {!backups.mayRestore && <p className="text-sm text-muted-foreground">This app puts a backup back only on the server: php nevela backup:restore &lt;name&gt;.</p>}
    </>
  );
}
