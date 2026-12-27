import { Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator } from "react-native";
import { useServer } from "@/lib/config";
import { Page } from "@/ui";
import { NoServer } from "@/ui/no-server";
import { PairReceive } from "@/ui/pair-receive";
import { useOpenLink } from "@/ui/use-open-link";

/** Receives a link from another device. The page stays below the opened link, so nothing is lost. */
export default function EnterCode() {
  const { t } = useTranslation();
  const { server, config, failed } = useServer();
  const { open, busy } = useOpenLink();
  return (
    <Page>
      <Stack.Screen options={{ title: t("receive.enterCode") }} />
      {server && config ? (
        <PairReceive
          key={server}
          server={server}
          config={config}
          opening={busy}
          onOpen={(url) => void open(url)}
        />
      ) : server && failed ? (
        <NoServer server={server} />
      ) : (
        <ActivityIndicator />
      )}
    </Page>
  );
}
