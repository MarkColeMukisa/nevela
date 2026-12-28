import type { Frequency, Plan } from "./actions";

/**
 * When a backup plan runs, worked out in the browser so the page can say "next run" while
 * the plan is being changed. The same rules as Laravel's Backup\Schedule: times are the
 * server's timezone, and a newly saved plan runs at its next time, not at one already gone.
 */

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/** What each frequency means, for its option. */
export function frequencyDetail(frequency: Frequency, plan: Pick<Plan, "weekday" | "day">): string {
  switch (frequency) {
    case "daily":
      return "Every day";
    case "weekly":
      return `Every ${WEEKDAYS[plan.weekday]}`;
    case "monthly":
      return `The ${ordinal(plan.day)} of the month`;
    case "yearly":
      return "The 1st of January";
  }
}

/**
 * The server's wall clock now, as a Date whose UTC fields are that wall clock. Arithmetic on
 * it is calendar arithmetic in the server's timezone.
 */
function wallClock(instant: Date, timezone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second));
}

function addPeriod(date: Date, frequency: Frequency, sign: 1 | -1): Date {
  const next = new Date(date);
  if (frequency === "daily") next.setUTCDate(next.getUTCDate() + sign);
  else if (frequency === "weekly") next.setUTCDate(next.getUTCDate() + 7 * sign);
  else if (frequency === "monthly") next.setUTCMonth(next.getUTCMonth() + sign);
  else next.setUTCFullYear(next.getUTCFullYear() + sign);
  return next;
}

/** The first time the plan names after `now`, as an instant. */
export function followingRun(plan: Plan, timezone: string, now: Date): Date {
  const wall = wallClock(now, timezone);
  const [hour, minute] = plan.time.split(":").map(Number);
  // Each run is worked out from its own date, compared as instants, as the server does.
  const day = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), hour, minute));
  if (plan.frequency === "weekly") day.setUTCDate(day.getUTCDate() - ((wall.getUTCDay() - plan.weekday + 7) % 7));
  if (plan.frequency === "monthly") day.setUTCDate(plan.day);
  if (plan.frequency === "yearly") day.setUTCMonth(0, 1);
  const previous = instantOf(day, timezone) > now ? addPeriod(day, plan.frequency, -1) : day;
  return instantOf(addPeriod(previous, plan.frequency, 1), timezone);
}

/**
 * The instant a wall-clock time in `timezone` names, by the timezone's offset then, not now.
 * As PHP does it: a time a daylight-saving change skips is read with the offset before the
 * change (02:30 is 03:30), and a time it repeats is the first of the two.
 */
function instantOf(wall: Date, timezone: string): Date {
  const offsetAt = (instant: number) => wallClock(new Date(instant), timezone).getTime() - instant;
  const day = 24 * 60 * 60 * 1000;
  const before = wall.getTime() - offsetAt(wall.getTime() - day);
  const after = wall.getTime() - offsetAt(wall.getTime() + day);
  const names = (instant: number) => wallClock(new Date(instant), timezone).getTime() === wall.getTime();
  const fits = [before, after].filter(names);
  return new Date(fits.length > 0 ? Math.min(...fits) : before);
}

/** "Sunday, January 3 at 02:00", in the server's timezone. */
export function serverTime(instant: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" }).format(instant);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
  return `${day} at ${time}`;
}

/** "in 5 days", "in 3 hours", "in a few minutes". */
export function fromNow(instant: Date, now: Date): string {
  const minutes = Math.round((instant.getTime() - now.getTime()) / 60000);
  if (minutes < 5) return "in a few minutes";
  if (minutes < 90) return `in ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `in ${hours} hours`;
  const days = Math.round(hours / 24);
  if (days < 60) return `in ${days} days`;
  return `in ${Math.round(days / 30)} months`;
}
