import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { parseShareLink } from "@skysend/transfer";
import { received } from "@/lib/received";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Hint, icons, SectionTitle, styles, Tile } from "@/ui";
import { DownloadCard } from "@/ui/download-card";
import { OfflineNotice } from "@/ui/no-server";
import { TabPage } from "@/ui/page";
import { ServerCard } from "@/ui/server-card";
import { useOpenLink } from "@/ui/use-open-link";

function isShareLink(text: string): boolean {
  try {
    parseShareLink(text.trim(), ["file", "note"]);
    return true;
  } catch {
    return false;
  }
}

/** How many of the last downloads the tab shows. */
const LAST = 3;

export default function Receive() {
  const { t } = useTranslation();
  const router = useRouter();
  const { open, busy } = useOpenLink();
  const items = useStore(received);
  const { server } = useStore(settings);

  /** A link in the clipboard opens at once, without one there is a page to type it in. */
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => "");
    if (isShareLink(text)) await open(text);
    else router.push("/enter-link");
  };

  return (
    <TabPage title={t("receive.title")} glow>
      <OfflineNotice />
      <View style={styles.tiles}>
        <Tile
          icon={icons.paste}
          title={t("receive.paste")}
          detail={t("receive.pasteText")}
          busy={busy}
          onPress={() => void paste()}
        />
        <Tile
          icon={icons.devices}
          title={t("receive.enterCode")}
          detail={t("receive.enterCodeText")}
          onPress={() => router.push("/enter-code")}
        />
      </View>
      {server && <ServerCard server={server} />}
      <SectionTitle
        more={items.length > 0 ? t("downloads.showAll") : undefined}
        onMore={() => router.push("/downloads")}
      >
        {t("downloads.title")}
      </SectionTitle>
      {items.length === 0 && <Hint>{t("downloads.emptyText")}</Hint>}
      {items.slice(0, LAST).map((item) => (
        <DownloadCard key={item.id} item={item} />
      ))}
    </TabPage>
  );
}
