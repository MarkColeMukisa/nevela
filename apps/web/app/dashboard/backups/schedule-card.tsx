"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangleIcon, CalendarClockIcon, CheckCircle2Icon, ClockIcon, SaveIcon, XCircleIcon } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm-dialog";
import { LocalTime } from "@/components/dashboard/local-time";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { saveScheduleAction, type Automatic, type Frequency, type Plan } from "./actions";
import { followingRun, fromNow, frequencyDetail, ordinal, serverTime, WEEKDAYS } from "./schedule";

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

function planOf(automatic: Automatic): Plan {
  const { enabled, frequency, time, weekday, day, keep } = automatic;
  return { enabled, frequency, time, weekday, day, keep };
}

function same(a: Plan, b: Plan): boolean {
  return a.enabled === b.enabled && a.frequency === b.frequency && a.time === b.time && a.weekday === b.weekday && a.day === b.day && a.keep === b.keep;
}

/**
 * When the automatic backup is made, and how many are kept: on or off, how often, the time
 * of day in the server's timezone, and when that makes the next one. Saving asks the
 * administrator to confirm it's them, and the other administrators are told.
 */
export function ScheduleCard({ automatic, held }: { automatic: Automatic; held: number }) {
  const router = useRouter();
  const confirmed = useConfirm();
  const [pending, startTransition] = useTransition();
  const saved = useMemo(() => planOf(automatic), [automatic]);
  const [plan, setPlan] = useState<Plan>(saved);
  const [now, setNow] = useState(() => new Date(automatic.now));
  // The viewer's own timezone is known only in the browser.
  const [inBrowser, setInBrowser] = useState(false);
  // A refresh for something else (Back up now) leaves edits alone: only a new saved plan replaces them.
  const savedKey = JSON.stringify(saved);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPlan(saved), [savedKey]);
  useEffect(() => {
    setInBrowser(true);
    setNow(new Date());
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(tick);
  }, []);

  const dirty = !same(plan, saved);
  // Only how many are kept changed: a run that is waiting stays where it was.
  const timingChanged = !same({ ...plan, keep: saved.keep }, saved);
  const locked = !automatic.mayChange || pending;
  const change = (values: Partial<Plan>) => setPlan((current) => ({ ...current, ...values }));
  const keepValid = Number.isInteger(plan.keep) && plan.keep >= 1 && plan.keep <= automatic.maxKeep;

  // Unchanged: when the server says. Changed: the plan's next time, as it will be once saved.
  const next = !plan.enabled ? null : timingChanged ? followingRun(plan, automatic.timezone, now) : automatic.nextRun ? new Date(automatic.nextRun) : null;
  const waiting = !timingChanged && plan.enabled && automatic.due;
  // The plan's time of day where the viewer is, which the browser alone knows.
  const planned = followingRun(plan, automatic.timezone, now);
  const yours = inBrowser ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(planned) : null;
  const theirs = inBrowser ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", timeZone: automatic.timezone }).format(planned) : null;
  // The scheduler writes down that it ran every five minutes: quiet for longer, it isn't running.
  // Measured when the page was loaded, by the server's clock: an open page doesn't go stale into a false alarm.
  const schedulerQuiet = plan.enabled && (automatic.schedulerRanAt === null || new Date(automatic.now).getTime() - new Date(automatic.schedulerRanAt).getTime() > 15 * 60_000);
  // The next backup is added first, then the oldest beyond `keep` go.
  const removed = held + 1 - plan.keep;

  const save = () =>
    startTransition(async () => {
      const result = await confirmed(() => saveScheduleAction(plan));
      if (!result.ok) return void toast.error(result.error);
      toast.success(plan.enabled ? "Schedule saved." : "Automatic backups are off.");
      router.refresh();
    });

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ClockIcon className="size-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <CardTitle>Schedule</CardTitle>
            <CardDescription>{plan.enabled ? "A full backup runs without anybody asking." : "Off: backups are made only when someone asks."}</CardDescription>
          </div>
        </div>
        <CardAction>
          <Switch checked={plan.enabled} onCheckedChange={(enabled) => change({ enabled })} disabled={locked} aria-label="Automatic backups" />
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-6">
        {!automatic.mayChange && (
          <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
            The schedule is set on the server (NEVELA_BACKUP_*) until <code>php nevela migrate</code> makes the table it is kept in.
          </p>
        )}

        <fieldset className={cn("flex flex-col gap-3", !plan.enabled && "opacity-60")} disabled={locked || !plan.enabled}>
          <legend className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">How often</legend>
          <RadioGroup value={plan.frequency} onValueChange={(frequency) => change({ frequency: frequency as Frequency })} className="grid gap-3 sm:grid-cols-2" disabled={locked || !plan.enabled}>
            {FREQUENCIES.map((option) => (
              <Label
                key={option.value}
                htmlFor={`frequency-${option.value}`}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-4 font-normal transition-colors hover:bg-muted/50",
                  plan.frequency === option.value && "border-primary bg-primary/5 hover:bg-primary/5",
                )}
              >
                <RadioGroupItem value={option.value} id={`frequency-${option.value}`} className="mt-0.5" />
                <span className="flex flex-col gap-1">
                  <span className="font-medium">{option.label}</span>
                  <span className="text-sm text-muted-foreground">{frequencyDetail(option.value, plan)}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        </fieldset>

        <div className={cn("grid gap-4 sm:grid-cols-2", !plan.enabled && "opacity-60")}>
          {plan.frequency === "weekly" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="backup-weekday">On</Label>
              <Select value={String(plan.weekday)} onValueChange={(value) => change({ weekday: Number(value) })} disabled={locked || !plan.enabled}>
                <SelectTrigger id="backup-weekday" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEEKDAYS.map((name, index) => (
                    <SelectItem key={name} value={String(index)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {plan.frequency === "monthly" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="backup-day">On the</Label>
              <Select value={String(plan.day)} onValueChange={(value) => change({ day: Number(value) })} disabled={locked || !plan.enabled}>
                <SelectTrigger id="backup-day" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                    <SelectItem key={day} value={String(day)}>
                      {ordinal(day)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="backup-time">Time of day</Label>
            <Input
              id="backup-time"
              type="time"
              step={60}
              required
              value={plan.time}
              onChange={(event) => event.target.value && change({ time: event.target.value.slice(0, 5) })}
              disabled={locked || !plan.enabled}
              className="w-full tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              The server&apos;s time ({automatic.timezone}).{yours && theirs && yours !== theirs ? ` ${theirs} there is ${yours} where you are.` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="backup-keep">Keep the latest</Label>
          <div className="flex items-center gap-3">
            <Input
              id="backup-keep"
              type="number"
              inputMode="numeric"
              min={1}
              max={automatic.maxKeep}
              value={Number.isNaN(plan.keep) ? "" : plan.keep}
              onChange={(event) => change({ keep: event.target.valueAsNumber })}
              disabled={locked}
              aria-invalid={!keepValid}
              className="w-28 tabular-nums"
            />
            <span className="text-sm text-muted-foreground">backups. The oldest is removed when a new one is made.</span>
          </div>
          {keepValid && plan.keep < saved.keep && removed > 0 && (
            <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangleIcon className="size-4 shrink-0" aria-hidden="true" />
              {removed === 1 ? "The oldest backup is" : `The oldest ${removed} backups are`} removed at the next backup.
            </p>
          )}
          {!keepValid && <p className="text-sm text-destructive">From 1 to {automatic.maxKeep}.</p>}
        </div>

        <div className="flex items-center gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
          <CalendarClockIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {waiting ? (
            <span>
              <span className="font-medium">Due now</span>
              <span className="text-muted-foreground">{automatic.last ? ": none has been made since its time." : ": none has been made yet."} The scheduler makes it within a minute.</span>
            </span>
          ) : next ? (
            <span>
              <span className="text-muted-foreground">Next run </span>
              <span className="font-medium">{serverTime(next, automatic.timezone)}</span>
              <span className="text-muted-foreground"> · {fromNow(next, now)}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">No automatic backups. Use Back up now, or turn the schedule on.</span>
          )}
        </div>

        {schedulerQuiet && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <span className="font-medium">
                {automatic.schedulerRanAt ? (
                  <>
                    The scheduler hasn&apos;t run since <LocalTime value={automatic.schedulerRanAt} />
                  </>
                ) : (
                  "The scheduler isn't running on this server"
                )}
              </span>
              <span>
                Nothing is backed up on its own until it is. On a server, add the cron line <code className="font-mono text-xs whitespace-nowrap">* * * * * cd /path/to/your-app/apps/api &amp;&amp; php artisan schedule:run</code> (Laravel Cloud and Forge
                can do it for you). On your computer, <code className="font-mono text-xs whitespace-nowrap">php artisan schedule:work</code>.
              </span>
            </div>
          </div>
        )}

        {automatic.last && (
          <p className={cn("flex items-start gap-2 text-sm", automatic.last.ok ? "text-muted-foreground" : "text-destructive")}>
            {automatic.last.ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden="true" /> : <XCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            <span>
              {automatic.last.ok ? "Last scheduled backup " : "The last scheduled backup failed, "}
              <LocalTime value={automatic.last.at} />
              {automatic.last.ok ? "." : `: ${automatic.last.error}`}
            </span>
          </p>
        )}
      </CardContent>

      <CardFooter className="justify-between gap-3 border-t">
        <p className="text-xs text-muted-foreground">
          {automatic.saved && automatic.updatedAt ? (
            <>
              Set by {automatic.updatedBy ?? "an administrator"}, <LocalTime value={automatic.updatedAt} />
            </>
          ) : (
            "From the server's settings until saved here."
          )}
        </p>
        <div className="flex gap-2">
          {dirty && (
            <Button variant="ghost" disabled={pending} onClick={() => setPlan(saved)}>
              Undo
            </Button>
          )}
          <Button onClick={save} disabled={locked || !dirty || !keepValid}>
            {pending ? <Spinner data-icon="inline-start" /> : <SaveIcon data-icon="inline-start" />}
            Save schedule
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
