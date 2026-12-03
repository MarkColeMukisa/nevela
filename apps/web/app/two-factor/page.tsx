import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { TwoFactorForm } from "@/components/auth/two-factor-form";
import { redirect } from "next/navigation";
import { pendingSecondStep } from "@/lib/second-step";
import { safeRedirectPath } from "@/lib/session";
import { noIndex } from "@/lib/seo";

export async function generateMetadata() {
  const waiting = await pendingSecondStep();
  return { title: waiting?.risk ? "Is this you?" : "Verify it's you", robots: noIndex };
}

/**
 * Reached after a correct password on an account with two-factor on (lib/auth-client.ts sends
 * people here), and after any sign-in that looks high-risk: then the code is already emailed.
 */
export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Nothing is waiting: they came here directly, or took more than ten minutes.
  const waiting = await pendingSecondStep();
  if (!waiting) redirect(`/sign-in?next=${encodeURIComponent(safeRedirectPath(next))}`);
  return (
    <AuthShell
      title={waiting.risk ? "Is this you?" : "Verify it's you"}
      subtitle={waiting.risk ? "This sign-in doesn't look like your usual one, so we've emailed you a code." : "Your account uses two-factor authentication."}
      footer={
        <Link href="/sign-in" className="font-medium text-link hover:underline">
          Use a different account
        </Link>
      }
    >
      {/* What Laravel said this sign-in can be finished with: after an emailed link, not another email. */}
      <TwoFactorForm
        methods={{ authenticator: waiting.methods.includes("totp"), email: waiting.methods.includes("email") }}
        backup={waiting.methods.includes("backup")}
        sent={waiting.sent}
        next={safeRedirectPath(next)}
      />
    </AuthShell>
  );
}
