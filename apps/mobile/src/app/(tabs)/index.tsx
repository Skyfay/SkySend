import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View, type ViewStyle } from "react-native";
import { blocksToSend } from "@web/note-editor";
import { useServer } from "@/lib/config";
import { hostOf } from "@/lib/format";
import { isOver, links } from "@/lib/links";
import { offline } from "@/lib/network";
import { useQuota } from "@/lib/quota";
import { addBlock, noteDrafts, pickedFiles, removePicked } from "@/lib/outgoing";
import { arriving, cancelArriving, type Source } from "@/lib/picking";
import { useStore } from "@/lib/store";
import { Card, Hint, icons, ItemRow, SectionTitle, Sign, styles, tap, Tile } from "@/ui";
import { LinkRows } from "@/ui/link-row";
import { Connecting, NoServer, OfflineNotice, SilentServer } from "@/ui/no-server";
import { TabPage } from "@/ui/page";
import { FilesPreview } from "@/ui/preview";
import { ServerCard } from "@/ui/server-card";
import { useSignIn } from "@/ui/sign-in";
import { SwipeRow } from "@/ui/swipe-row";
import { useAddFiles } from "@/ui/use-add-files";
import { useNow } from "@/ui/use-now";
import { WideMenu } from "@/ui/wide-menu";

/** How many of the last links the page shows. */
const LAST = 3;

/** For a tile in a place of its own, as high as that and never less than its content. */
const FILL = { flexGrow: 1, flexShrink: 0, flexBasis: "auto" } as const;

/** The start page: what to send, and what was sent last. */
export default function Send() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config, failed, retrying } = useServer();
  const now = useNow(30_000);
  const active = useStore(links).filter((link) => !isOver(link, now));
  const signIn = useSignIn(
    server,
    config,
    !!config && (config.oidcProtectFiles || config.oidcProtectNotes),
  );
  const quota = useQuota(server, config);
  const noNetwork = useStore(offline);
  if (!server) return null;
  if (failed && !noNetwork) {
    return (
      <TabPage title={t("send.offline", { host: hostOf(server) })} glow>
        <SilentServer server={server} retrying={retrying} />
      </TabPage>
    );
  }
  return (
    <TabPage title={t("send.what")} glow>
      {failed ? (
        <>
          <NoServer server={server} retrying={retrying} />
          <ServerCard server={server} />
        </>
      ) : !config ? (
        <Connecting server={server} />
      ) : (
        <>
          <OfflineNotice />
          {signIn.notice}
          <Start services={config.enabledServices} full={quota !== null && quota.remaining <= 0} />
          <ServerCard server={server} quota={quota} />
        </>
      )}
      {active.length > 0 && (
        <>
          <SectionTitle
            more={active.length > LAST ? t("downloads.showAll") : undefined}
            onMore={() => router.navigate("/links")}
          >
            {t("send.recent")}
          </SectionTitle>
          <LinkRows list={active.slice(0, LAST)} now={now} />
        </>
      )}
    </TabPage>
  );
}

/** `full` when the server takes no more files for now, notes do not count. */
function Start({ services, full }: { services: readonly string[]; full: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const picked = useStore(pickedFiles);
  const coming = useStore(arriving);
  const drafts = blocksToSend(useStore(noteDrafts)).length;
  const addFiles = useAddFiles();
  const [withFiles, withNotes] = [services.includes("file"), services.includes("note")];

  const pick = (source: Source) =>
    void addFiles(source).then((added) => added && router.push("/files"));
  const write = () => {
    // A note starts with a text, so someone can type at once.
    if (noteDrafts.get().length === 0) addBlock("text");
    router.push("/note");
  };
  const note = withNotes && (
    <View style={styles.grow}>
      <Tile
        icon={icons.note}
        title={t("common.note")}
        detail={t(drafts > 0 ? "send.draft" : "send.noteText")}
        style={FILL}
        onPress={write}
      />
    </View>
  );
  return (
    <>
      {withFiles && (
        <View style={styles.tiles}>
          <Tile
            icon={icons.photo}
            title={t("send.photos")}
            detail={t("send.photosHint")}
            disabled={full}
            onPress={() => pick("photos")}
          />
          <Tile
            icon={icons.camera}
            title={t("send.camera")}
            detail={t("send.cameraHint")}
            disabled={full}
            onPress={() => pick("camera")}
          />
        </View>
      )}
      <View style={[styles.tiles, { marginTop: -4 }]}>
        {withFiles && <FilesTile disabled={full} onPick={pick} />}
        {note}
      </View>
      {!withFiles && <Hint>{t("send.offFiles")}</Hint>}
      {!withNotes && <Hint>{t("send.offNote")}</Hint>}
      {(picked.length > 0 || coming) && (
        <Card>
          <SwipeRow
            onDelete={() => {
              cancelArriving();
              removePicked(pickedFiles.get());
            }}
          >
            <ItemRow
              sign={
                picked.length > 0 ? <FilesPreview files={picked} /> : <Sign icon={icons.folder} />
              }
              title={t("send.selection")}
              detail={
                coming
                  ? t("send.arrived", { done: coming.done, total: coming.total })
                  : t("common.files", { count: picked.length })
              }
              onPress={() => router.push("/files")}
            />
          </SwipeRow>
        </Card>
      )}
    </>
  );
}

/** Files or a whole folder, which the systems choose in two different pickers. */
function FilesTile({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (source: "files" | "folder") => void;
}) {
  const { t } = useTranslation();
  const tile = (style: ViewStyle) => (
    <Tile
      icon={icons.folder}
      title={t("send.files")}
      detail={t("send.filesHint")}
      disabled={disabled}
      style={style}
    />
  );
  if (disabled) return <View style={styles.grow}>{tile(FILL)}</View>;
  return (
    <WideMenu
      style={styles.grow}
      actions={[
        { id: "files", title: t("send.chooseFiles") },
        { id: "folder", title: t("send.chooseFolder") },
      ]}
      onPressAction={({ nativeEvent: { event } }) => {
        tap();
        onPick(event === "folder" ? "folder" : "files");
      }}
    >
      {/* As high as the tile next to it, which can have more lines. */}
      {(width, height) => tile({ flex: 0, width, minHeight: Math.max(height, 128) })}
    </WideMenu>
  );
}
