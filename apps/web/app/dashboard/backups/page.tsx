import { redirect } from "next/navigation";
import { LocalTime } from "@/components/dashboard/local-time";
import { PageHeader } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dashboardSession } from "@/lib/dashboard";
import { loadBackups } from "./actions";
import { BackUpNowButton, BackupRowActions } from "./backup-actions";

export const metadata = { title: "Backups" };

const REASONS: Record<string, string> = {
  scheduled: "Nightly",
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

/**
 * Copies of the whole database: made each night, or now; downloaded, put back or removed.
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

  const where = `on the ${backups.disk} disk, keeping the latest ${backups.keep}`;
  return (
    <>
      <PageHeader
        title="Backups"
        description={`Copies of the whole database, ${backups.schedule ? `made each night at ${backups.schedule} (the server's time)` : "made when you ask (the nightly one is off)"}, ${where}. On the server: php nevela backup.`}
        crumbs={crumbs}
        actions={<BackUpNowButton disabled={backups.problem !== null} />}
      />

      {backups.problem && (
        <Alert variant="destructive">
          <AlertTitle>No backups can be made on this server</AlertTitle>
          <AlertDescription>{backups.problem}</AlertDescription>
        </Alert>
      )}

      {backups.data.length === 0 ? (
        <Empty className="rounded-xl border border-dashed">
          <EmptyHeader>
            <EmptyTitle>No backups yet</EmptyTitle>
            <EmptyDescription>{backups.schedule ? `The first is made tonight at ${backups.schedule}, if the scheduler is running. Or make one now.` : "Make one now."}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Backup</TableHead>
                <TableHead>Made</TableHead>
                <TableHead>Size</TableHead>
                <TableHead className="w-72">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {backups.data.map((backup) => (
                <TableRow key={backup.name}>
                  <TableCell className="font-mono text-xs">
                    <div className="flex items-center gap-2">
                      {backup.name}
                      <Badge variant={backup.reason === "before-restore" ? "secondary" : "outline"}>{REASONS[backup.reason] ?? backup.reason}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground tabular-nums">
                    <LocalTime value={backup.createdAt} />
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground tabular-nums">{size(backup.size)}</TableCell>
                  <TableCell>
                    <BackupRowActions name={backup.name} mayRestore={backups.mayRestore} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {!backups.mayRestore && <p className="text-sm text-muted-foreground">This app puts a backup back only on the server: php nevela backup:restore &lt;name&gt;.</p>}
    </>
  );
}
