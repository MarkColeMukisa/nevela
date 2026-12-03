"use client";

import { useEffect, useState } from "react";
import { authClient, type SignInAlert } from "@/lib/auth-client";
import { authErrorMessage } from "./sign-in-flow";
import { FormMessage, PrimaryButton } from "./ui";

/**
 * "That wasn't me", for a risky sign-in someone was told about by email, in the bell or by push.
 * It shows the sign-in, and ending it emails the account a way to choose a new password: this
 * page never changes the password itself, since whoever got in sees the same link in the bell.
 */
export function NotMe({ token }: { token: string }) {
  const [signIn, setSignIn] = useState<SignInAlert | null>(null);
  const [gone, setGone] = useState(false);
  const [pending, setPending] = useState(false);
  const [ended, setEnded] = useState<{ sent: "link" | "code"; email: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authClient.signInAlert(token).then(({ data, error }) => (error ? setGone(true) : setSignIn(data.signIn)));
  }, [token]);

  const end = async () => {
    setPending(true);
    setError(null);
    const { data, error } = await authClient.notMe(token);
    setPending(false);
    if (error) return error.code === "INVALID_TOKEN" ? setGone(true) : setError(authErrorMessage(error));
    setSignIn(data.signIn);
    setEnded({ sent: data.sent, email: data.email });
  };

  if (gone) return <FormMessage>This link has expired or is wrong. If someone else got into your account, reset your password.</FormMessage>;
  if (!signIn) return <p className="text-center text-sm text-muted-foreground">Looking it up…</p>;

  const when = new Date(signIn.at).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
  const where = [signIn.address, signIn.country].filter(Boolean).join(", ");

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border p-4 text-sm">
        <dt className="text-muted-foreground">When</dt>
        <dd>{when}</dd>
        <dt className="text-muted-foreground">Device</dt>
        <dd>{signIn.device}</dd>
        {where ? (
          <>
            <dt className="text-muted-foreground">From</dt>
            <dd>{where}</dd>
          </>
        ) : null}
      </dl>
      {ended || signIn.answered ? (
        <FormMessage tone="success">
          That sign-in has ended.{" "}
          {ended
            ? `We've emailed ${ended.email} ${ended.sent === "link" ? "a link" : "a code"} to choose a new password. Choosing one signs out every device.`
            : "Choose a new password from the email we sent you."}
        </FormMessage>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">If this was you, there&apos;s nothing to do. If it wasn&apos;t, end it now: we&apos;ll email you a way to choose a new password.</p>
          <FormMessage>{error}</FormMessage>
          <PrimaryButton type="button" pending={pending} onClick={end}>
            That wasn&apos;t me
          </PrimaryButton>
        </>
      )}
    </div>
  );
}
