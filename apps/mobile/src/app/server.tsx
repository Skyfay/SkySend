import { useTranslation } from "react-i18next";
import { hostOf } from "@/lib/format";
import { setStartWith, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Card, Hint, INSET, Rows, SectionTitle, SwitchRow } from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { Sheet } from "@/ui/page";
import { useInstances, useOtherWays, useServerRows, useSilentServers } from "@/ui/servers";
import { useConnect } from "@/ui/use-connect";

/** The sheet to change the server, while the app runs. */
export default function Server() {
  const { t } = useTranslation();
  const { server, servers, startWith } = useStore(settings);
  useInstances();
  const silent = useSilentServers();
  const { checking, take } = useConnect();
  const known = servers.map(({ url }) => url);
  const rows = useServerRows({ checking, silent, onTake: take });
  const ways = useOtherWays({ checking, shown: known, onTake: take });
  if (!server) return null;
  return (
    <Sheet title={t("server.switch")}>
      <OfflineNotice />
      <SectionTitle>{t("server.yours")}</SectionTitle>
      <Rows inset={INSET.item}>{rows(known)}</Rows>
      <Hint>{t("server.linksStay")}</Hint>
      <SectionTitle>{t("server.other")}</SectionTitle>
      <Rows inset={INSET.item}>{ways}</Rows>
      <Card>
        <SwitchRow
          label={t("server.alwaysHost", { host: hostOf(startWith ?? server) })}
          value={startWith !== null}
          onChange={(on) => setStartWith(on ? server : null)}
        />
      </Card>
      {startWith !== server && (
        <Hint>
          {startWith ? t("server.now", { host: hostOf(server) }) : t("server.otherwiseAsks")}
        </Hint>
      )}
    </Sheet>
  );
}
