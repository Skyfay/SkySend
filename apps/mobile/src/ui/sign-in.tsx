import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import { hostOf } from "@/lib/format";
import { noted, problemText } from "@/lib/problems";
import { isValid, loadSession, sessions, signIn, signingIn, signOut } from "@/lib/session";
import { useStore } from "@/lib/store";
import { Button, Card, Hint, icons, ItemRow, Row, Rows, Sign, styles, Txt } from "./index";
import { useNow } from "./use-now";

/** The session of a server: undefined while the keychain is asked, null without one. */
function useSession(server: string | null) {
  const session = useStore(sessions)[server ?? ""];
  const now = useNow(30_000);
  useEffect(() => {
    if (server && session === undefined) void loadSession(server);
  }, [server, session]);
  return session === undefined ? undefined : isValid(session, now) ? session : null;
}

/**
 * Whether someone has to sign in before they send, and what the page shows for it. A server from
 * before the login of the app only gets a sentence, since the app cannot sign in there.
 */
export function useSignIn(
  server: string | null,
  config: ServerConfig | null,
  protectedHere: boolean,
) {
  const { t } = useTranslation();
  const session = useSession(server);
  if (!server || !config || !protectedHere || session) return { missing: false, notice: null };
  const notice = !config.oidcAppLogin ? (
    <Hint danger>{t("signIn.oldServer")}</Hint>
  ) : (
    session === null && <SignInCard server={server} />
  );
  return { missing: true, notice };
}

/** Opens the login and says why when it did not work. Closing the window needs no answer. */
function useSignInButton(server: string) {
  const { t } = useTranslation();
  const busy = useStore(signingIn);
  const open = () => {
    noted("sign-in", () => signIn(server)).catch((err: unknown) =>
      Alert.alert(t("signIn.failed"), problemText(err)),
    );
  };
  return { busy, open };
}

function SignInCard({ server }: { server: string }) {
  const { t } = useTranslation();
  const { busy, open } = useSignInButton(server);
  return (
    <Card style={styles.padded}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Sign icon={icons.person} />
        <View style={styles.grow}>
          <Txt kind="headline">{t("signIn.title")}</Txt>
          <Txt kind="label" color="muted">
            {t("signIn.text", { host: hostOf(server) })}
          </Txt>
        </View>
      </View>
      <Button title={t("signIn.button")} busy={busy} onPress={open} />
    </Card>
  );
}

/** The account on a server that has a login, for the settings. */
export function AccountCard({ server }: { server: string }) {
  const { t } = useTranslation();
  const session = useSession(server);
  const { open } = useSignInButton(server);
  if (session === undefined) return null;
  const host = hostOf(server);
  if (!session) {
    return (
      <Card>
        <ItemRow
          sign={<Sign icon={icons.person} />}
          title={t("signIn.button")}
          detail={host}
          onPress={open}
        />
      </Card>
    );
  }
  const askToSignOut = () =>
    Alert.alert(t("signIn.outTitle"), t("signIn.outText", { host }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("signIn.out"), style: "destructive", onPress: () => void signOut(server) },
    ]);
  const name = session.name || session.email;
  return (
    <Rows>
      <ItemRow
        key="account"
        sign={<Sign text={initialsOf(name)} />}
        title={name}
        detail={t("signIn.signedInAt", { host })}
      />
      <Row
        key="out"
        color="danger"
        icon={icons.signOut}
        label={t("signIn.out")}
        onPress={askToSignOut}
      />
    </Rows>
  );
}

/** The first letters of the first and the last name. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? [words[0]!, words.at(-1)!] : [words[0] ?? ""];
  return letters
    .map((word) => [...word][0] ?? "")
    .join("")
    .toUpperCase();
}
