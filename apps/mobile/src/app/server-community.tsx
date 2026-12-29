import { useTranslation } from "react-i18next";
import { ActivityIndicator } from "react-native";
import { communityOf } from "@/lib/servers";
import { Hint, Txt } from "@/ui";
import { Sheet } from "@/ui/page";
import { InstanceRows, useInstances } from "@/ui/servers";
import { useColors } from "@/ui/theme";
import { useConnect } from "@/ui/use-connect";

/** The public servers of other people. */
export default function CommunityServers() {
  const { t } = useTranslation();
  const colors = useColors();
  const list = useInstances();
  const { checking, take } = useConnect();
  const community = communityOf(list);
  return (
    <Sheet title={t("server.community")}>
      <Txt color="muted">{t("server.communityText")}</Txt>
      {list === null ? (
        <ActivityIndicator color={colors.accentText} style={{ padding: 24 }} />
      ) : list === "failed" ? (
        <Hint>{t("server.loadFailed")}</Hint>
      ) : (
        <>
          <InstanceRows list={community} checking={checking} onTake={take} />
          <Hint>{t("server.communityHint")}</Hint>
        </>
      )}
    </Sheet>
  );
}
