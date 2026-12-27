import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import { hostOf } from "@/lib/format";
import { problemText } from "@/lib/problems";
import { isValid, loadSession, sessions, signIn, signingIn, signOut } from "@/lib/session";
import { useStore } from "@/lib/store";
import { Button, Card, Hint, Icon, icons, ItemRow, Row, Rows, styles, Txt } from "./index";
import { useColors } from "./theme";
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
    signIn(server).catch((err: unknown) => Alert.alert(t("signIn.failed"), problemText(err)));
  };
  return { busy, open };
}

function SignInCard({ server }: { server: string }) {
  const { t } = useTranslation();
  const colors = useColors();
  const { busy, open } = useSignInButton(server);
  return (
    <Card style={styles.padded}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={[styles.badge, { backgroundColor: colors.soft }]}>
          <Icon name={icons.person} size={21} color={colors.accentText} />
        </View>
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
export function AccountRows({ server }: { server: string }) {
  const { t } = useTranslation();
  const session = useSession(server);
  const { open } = useSignInButton(server);
  if (session === undefined) return null;
  if (!session) {
    return (
      <Rows>
        <Row key="in" icon={icons.person} label={t("signIn.button")} onPress={open} />
      </Rows>
    );
  }
  const askToSignOut = () =>
    Alert.alert(t("signIn.outTitle"), t("signIn.outText", { host: hostOf(server) }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("signIn.out"), style: "destructive", onPress: () => void signOut(server) },
    ]);
  return (
    <Rows>
      <ItemRow
        key="account"
        icon={icons.person}
        title={session.name || session.email}
        detail={session.name ? session.email : t("signIn.signedIn")}
      />
      <Row key="out" icon={icons.signOut} label={t("signIn.out")} onPress={askToSignOut} />
    </Rows>
  );
}
