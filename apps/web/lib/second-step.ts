import { cookies } from "next/headers";
import { COOKIE_PREFIX } from "@/lib/app";

/**
 * A sign-in that is waiting for its second step.
 *
 * After a right password (or an emailed link or code) on an account with two-factor on,
 * Laravel hands back a challenge instead of a token. So it does for a sign-in that looks
 * high-risk, on any account: then the step is a code it has already emailed ("reason": "risk"). It is kept here, in an httpOnly
 * cookie, until the code arrives: the browser only ever sends the code, never the
 * challenge. Laravel forgets the challenge after the same ten minutes.
 */
export const PENDING_COOKIE = `${COOKIE_PREFIX}_2fa`;
export const PENDING_MAX_AGE = 60 * 10;

/** The ways this sign-in can be finished, as Laravel names them. */
export type SecondStepMethod = "totp" | "email" | "backup";

export interface PendingSecondStep {
  challenge: string;
  methods: SecondStepMethod[];
  /** Asked because the sign-in looked high-risk, not because the account has two-factor on. */
  risk?: boolean;
  /** Whether Laravel has already emailed the code. */
  sent?: boolean;
}

export const encodePending = (pending: PendingSecondStep) => JSON.stringify({ c: pending.challenge, m: pending.methods, r: pending.risk ? 1 : 0, s: pending.sent ? 1 : 0 });

export async function pendingSecondStep(): Promise<PendingSecondStep | null> {
  const raw = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { c?: unknown; m?: unknown; r?: unknown; s?: unknown };
    if (typeof parsed.c !== "string" || !parsed.c) return null;
    const methods = Array.isArray(parsed.m) ? parsed.m.filter((m): m is SecondStepMethod => m === "totp" || m === "email" || m === "backup") : [];
    return { challenge: parsed.c, methods, risk: parsed.r === 1, sent: parsed.s === 1 };
  } catch {
    return null;
  }
}
