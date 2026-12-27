import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { parseShareLink } from "@skysend/transfer";
import { formatBytes } from "@/lib/format";
import { isImage } from "@/lib/names";
import { received } from "@/lib/received";
import { useStore } from "@/lib/store";
import { Icon, icons, Page, Row, Rows, styles, tap, TextButton, Txt, type IconName } from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { useSaving } from "@/ui/received";
import { useColors } from "@/ui/theme";
import { Thumb } from "@/ui/thumb";
import { useOpenLink } from "@/ui/use-open-link";

function isShareLink(text: string): boolean {
  try {
    parseShareLink(text.trim(), ["file", "note"]);
    return true;
  } catch {
    return false;
  }
}

/** How many of the last files the tab shows. */
const LAST = 3;

export default function Receive() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { open, busy } = useOpenLink();
  const { preview } = useSaving();
  const files = useStore(received).flatMap((item) => item.files);

  /** A link in the clipboard opens at once, without one there is a page to type it in. */
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => "");
    if (isShareLink(text)) await open(text);
    else router.push("/receive/link");
  };

  return (
    <Page>
      <OfflineNotice />
      <View style={local.tiles}>
        <Tile
          main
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
          onPress={() => router.push("/receive/code")}
        />
      </View>
      <View style={local.heading}>
        <Txt kind="section" heading style={styles.grow}>
          {t("downloads.title")}
        </Txt>
        {files.length > 0 && (
          <TextButton title={t("downloads.showAll")} onPress={() => router.push("/downloads")} />
        )}
      </View>
      {files.length === 0 ? (
        <Txt color="muted">{t("downloads.emptyText")}</Txt>
      ) : (
        <View>
          {files.slice(0, LAST).map((file) => (
            <Pressable
              key={file.id}
              onPress={() => preview(file)}
              accessibilityRole="button"
              style={({ pressed }) => [local.file, pressed && styles.pressed]}
            >
              {isImage(file.name) ? (
                <View style={local.thumb}>
                  <Thumb uri={file.id} image />
                </View>
              ) : (
                <View style={[styles.badge, local.thumb, { backgroundColor: colors.soft }]}>
                  <Icon name={icons.file} size={23} color={colors.accentText} />
                </View>
              )}
              <View style={styles.grow}>
                <Txt lines={1}>{file.name}</Txt>
                <Txt kind="label" color="muted">
                  {formatBytes(file.size)}
                </Txt>
              </View>
            </Pressable>
          ))}
        </View>
      )}
      {files.length > LAST && (
        <Rows>
          <Row
            label={t("common.files", { count: files.length })}
            onPress={() => router.push("/downloads")}
          />
        </Rows>
      )}
    </Page>
  );
}

function Tile({
  icon,
  title,
  detail,
  main = false,
  busy = false,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  main?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const white = main && local.onTile;
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      disabled={busy}
      accessibilityRole="button"
      style={({ pressed }) => [
        local.tile,
        { backgroundColor: main ? colors.tile : colors.soft },
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color="#ffffff" />
      ) : (
        <Icon name={icon} size={32} color={main ? "#ffffff" : colors.accentText} />
      )}
      <View style={{ gap: 2 }}>
        <Txt kind="section" style={white}>
          {title}
        </Txt>
        <Txt kind="small" color="muted" style={white}>
          {detail}
        </Txt>
      </View>
    </Pressable>
  );
}

const local = StyleSheet.create({
  tiles: { flexDirection: "row", gap: 12 },
  tile: {
    flex: 1,
    minHeight: 176,
    borderRadius: 34,
    borderCurve: "continuous",
    padding: 18,
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  onTile: { color: "#ffffff" },
  heading: { flexDirection: "row", alignItems: "center", minHeight: 48, marginBottom: -10 },
  file: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 14 },
  thumb: { width: 48, height: 48 },
});
