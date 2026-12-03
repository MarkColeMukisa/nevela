import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { NotMe } from "@/components/auth/not-me";
import { FormMessage } from "@/components/auth/ui";
import { noIndex } from "@/lib/seo";

export const metadata = { title: "Was this you?", robots: noIndex };

/** The "That wasn't me" link in the email, the bell and the push about a risky sign-in. */
export default async function NotMePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthShell
      title="Was this you?"
      footer={
        <Link href="/sign-in" className="font-medium text-link hover:underline">
          Back to sign in
        </Link>
      }
    >
      {token ? <NotMe token={token} /> : <FormMessage>This link is missing its code. Open it again from the email.</FormMessage>}
    </AuthShell>
  );
}
