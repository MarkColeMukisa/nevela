import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Body, Button, Card, Notice, Row, Screen, Title } from "@/components/ui";
import { ApiError, api, messageOf } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { spacing } from "@/lib/theme";

type SignInAlert = { at: string; device: string; address: string | null; country: string | null; ended: boolean; answered: boolean };

/**
 * "Was this you?", from the bell or a push about a risky sign-in. Ending it emails the account a
 * code to choose a new password with: this screen never changes the password itself, since
 * whoever got in sees the same notice.
 */
export default function NotMe() {
  const auth = useAuth();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [signIn, setSignIn] = useState<SignInAlert | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (typeof token !== "string" || token === "") return setGone(true);
    api.post<{ signIn: SignInAlert }>("/auth/sign-ins/alert", { token }, { auth: false })
      .then((answer) => setSignIn(answer.signIn))
      .catch(() => setGone(true));
  }, [token]);

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      const answer = await api.post<{ email: string; signIn: SignInAlert }>("/auth/sign-ins/not-me", { token, method: "code" }, { auth: false });
      setSignIn(answer.signIn);
      setEnded(answer.email);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "INVALID_TOKEN") setGone(true);
      else setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const when = signIn ? new Date(signIn.at).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }) : "";
  const where = signIn ? [signIn.address, signIn.country].filter(Boolean).join(", ") : "";
  const email = auth.user?.email;

  return (
    <Screen edges={["bottom"]}>
      <View style={{ gap: spacing.xs }}>
        <Title>Was this you?</Title>
        {gone ? <Body muted>This link has expired or is wrong. If someone else got into your account, reset your password.</Body> : null}
      </View>

      {signIn ? (
        <>
          <Card>
            <Row icon="time-outline" label={when} />
            <Row icon="phone-portrait-outline" label={signIn.device} last={!where} />
            {where ? <Row icon="location-outline" label={where} last /> : null}
          </Card>
          {ended !== null || signIn.answered ? (
            <>
              <Notice tone="success">{ended !== null ? `That sign-in has ended. We've emailed ${ended} a code to choose a new password with. Choosing one signs out every device.` : "That sign-in has ended. Choose a new password with the code we emailed you."}</Notice>
              <Button label="Enter the code" onPress={() => router.push({ pathname: "/forgot-password", params: email ? { email, sent: "1" } : {} })} />
            </>
          ) : (
            <>
              <Body muted>If this was you, there's nothing to do. If it wasn't, end it now: we'll email you a code to choose a new password with.</Body>
              {error ? <Notice>{messageOf(error)}</Notice> : null}
              <Button label="That wasn't me" busy={busy} onPress={end} />
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}
