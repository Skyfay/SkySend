import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { useServer } from "@/lib/config";
import { formatBytes, timeLeft } from "@/lib/format";
import { isOver, links, type SavedLink } from "@/lib/links";
import { addBlock, noteDrafts, pickedFiles } from "@/lib/outgoing";
import { blocksToSend } from "@web/note-editor";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, Page, styles, tap, Txt } from "@/ui";
import { LinesArt, PhotosArt, Ring } from "@/ui/art";
import { useLinkName } from "@/ui/link-details";
import { NoServer, OfflineNotice } from "@/ui/no-server";
import { useSignIn } from "@/ui/sign-in";
import { useColors } from "@/ui/theme";
import { useNow } from "@/ui/use-now";

/** The start page: what to send, and the link that was made last. */
export default function Send() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, config, failed } = useServer();
  const picked = useStore(pickedFiles).length;
  const drafts = blocksToSend(useStore(noteDrafts)).length;
  const now = useNow(30_000);
  const last = useStore(links).find((link) => !isOver(link, now));

  const signIn = useSignIn(
    server,
    config,
    !!config && (config.oidcProtectFiles || config.oidcProtectNotes),
  );

  if (!server) return null;
  if (failed) {
    return (
      <Page>
        <NoServer server={server} />
      </Page>
    );
  }
  if (!config) {
    return (
      <Page>
        <ActivityIndicator color={colors.accentText} style={{ padding: 32 }} />
      </Page>
    );
  }
  const open = (path: "/files" | "/note") => () => {
    tap();
    // A note starts with a text, so someone can type at once.
    if (path === "/note" && noteDrafts.get().length === 0) addBlock("text");
    router.push(path);
  };
  const { enabledServices } = config;
  return (
    <Page>
      <OfflineNotice />
      {signIn.notice}
      {enabledServices.includes("file") ? (
        <Pressable
          onPress={open("/files")}
          accessibilityRole="button"
          style={({ pressed }) => [
            local.files,
            { backgroundColor: colors.tile },
            pressed && styles.pressed,
          ]}
        >
          <View style={local.photos}>
            <PhotosArt size={196} stroke={colors.tile} />
          </View>
          <Txt kind="title" style={local.onTile}>
            {t("send.files")}
          </Txt>
          <Txt kind="label" style={local.onTile}>
            {picked > 0
              ? t("send.picked", { what: t("common.files", { count: picked }) })
              : t("send.filesUpTo", { size: formatBytes(config.fileMaxSize) })}
          </Txt>
        </Pressable>
      ) : (
        <Hint>{t("send.offFiles")}</Hint>
      )}
      {enabledServices.includes("note") ? (
        <Pressable
          onPress={open("/note")}
          accessibilityRole="button"
          style={({ pressed }) => [
            local.note,
            { backgroundColor: colors.soft },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.grow}>
            <Txt kind="title">{t("common.note")}</Txt>
            <Txt kind="label" color="muted">
              {t(drafts > 0 ? "send.draft" : "send.noteText")}
            </Txt>
          </View>
          <LinesArt size={88} line={colors.fill} accent={colors.accentText} />
        </Pressable>
      ) : (
        <Hint>{t("send.offNote")}</Hint>
      )}
      {last && <Last link={last} now={now} />}
    </Page>
  );
}

function Last({ link, now }: { link: SavedLink; now: number }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const nameOf = useLinkName();
  const used = link.used ?? 0;
  const time = timeLeft(link.expiresAt, now);
  const count = link.limit > 0 ? t("receive.used", { used, max: link.limit }) : `${used}`;
  return (
    <View style={{ gap: 4, paddingTop: 4 }}>
      <Txt kind="section" heading>
        {t("send.recent")}
      </Txt>
      <Pressable
        onPress={() => router.push({ pathname: "/link/[id]", params: { id: link.id } })}
        accessibilityRole="button"
        style={({ pressed }) => [local.last, pressed && styles.pressed]}
      >
        <View>
          <Ring
            part={link.limit > 0 ? used / link.limit : 0}
            track={colors.line}
            color={colors.accent}
          />
          <View style={local.used}>
            <Txt kind="small" style={local.number}>
              {used}
            </Txt>
          </View>
        </View>
        <View style={styles.grow}>
          <Txt lines={1}>{nameOf(link)}</Txt>
          <Txt kind="label" color="muted" lines={2}>
            {[
              `${t(link.type === "file" ? "send.downloads" : "send.views")}: ${count}`,
              time && t("links.left", { time }),
            ]
              .filter(Boolean)
              .join(", ")}
          </Txt>
        </View>
        <Icon name={icons.next} size={14} color={colors.muted} />
      </Pressable>
    </View>
  );
}

const local = StyleSheet.create({
  files: {
    minHeight: 232,
    borderRadius: 34,
    borderCurve: "continuous",
    padding: 22,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  photos: { position: "absolute", right: -8, top: 6 },
  onTile: { color: "#ffffff" },
  note: {
    minHeight: 112,
    borderRadius: 34,
    borderCurve: "continuous",
    paddingHorizontal: 22,
    paddingVertical: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  last: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 14, paddingRight: 4 },
  used: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  number: { fontWeight: "700" },
});
