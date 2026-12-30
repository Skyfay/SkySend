import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { useServer } from "@/lib/config";
import type { PickedFile } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { pickedFiles, removePicked } from "@/lib/outgoing";
import { arriving, cancelArriving, type Arriving, type Source } from "@/lib/picking";
import { uploadSize, useQuota } from "@/lib/quota";
import { roomFor, sentEntries, sizeOf, tilesOf, type FolderTile, type Room } from "@/lib/selection";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Hint,
  icons,
  Notice,
  ProgressBar,
  RoundButton,
  Row,
  Rows,
  styles,
  Txt,
} from "@/ui";
import { FileGrid } from "@/ui/file-grid";
import { OfflineNotice } from "@/ui/no-server";
import { Page } from "@/ui/page";
import { FolderSign, Preview } from "@/ui/preview";
import { RemoveFile } from "@/ui/remove-file";
import { useSignIn } from "@/ui/sign-in";
import { SOURCES, useAddFiles } from "@/ui/use-add-files";

/** Empty places for files on their way. More would only make the page long. */
const MOST_WAITING = 30;

/** The files to send, each with what it looks like. */
export default function Files() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config } = useServer();
  const files = useStore(pickedFiles);
  const coming = useStore(arriving);
  const addFiles = useAddFiles();
  const refused = !!config && !config.enabledServices.includes("file");
  const quota = useQuota(server, config);
  const tooMuch = quota !== null && uploadSize(sentEntries(files)) > quota.remaining;
  const signIn = useSignIn(server, config, config?.oidcProtectFiles ?? false);
  const room = config && roomFor(config, files);
  const tooMany = room !== null && room.left < 0;
  const tooLarge = room !== null && room.tooLarge;
  const any = files.length > 0 || coming !== null;
  const stopped = refused || tooMuch || tooMany || tooLarge || signIn.missing;

  return (
    <Page
      close
      title={t("send.selection")}
      right={any && <AddMenu disabled={coming !== null || (room !== null && room.left <= 0)} />}
      footer={
        <Button
          title={t("common.next")}
          disabled={files.length === 0 || coming !== null || !config || stopped}
          onPress={() => router.push({ pathname: "/send-options", params: { kind: "file" } })}
        />
      }
    >
      <OfflineNotice />
      {signIn.notice}
      {refused && <Hint>{t("send.offFiles")}</Hint>}
      {/* After a change of the server, or with files from another app. */}
      {tooMany && !coming && (
        <Notice
          action={{
            title: t("send.removeLast", { count: -room.left }),
            onPress: () => removePicked(files.slice(room.left)),
          }}
        >
          {`${t("problem.tooMany", { count: room.most })} ${t("send.overLimit", { count: -room.left })}`}
        </Notice>
      )}
      {tooLarge && !tooMany && (
        <Notice>{t("problem.tooLarge", { size: formatBytes(room.mostBytes) })}</Notice>
      )}
      {tooMuch && (
        <Notice>{t("quota.doesNotFit", { remaining: formatBytes(quota.remaining) })}</Notice>
      )}
      {any ? (
        <Selection files={files} coming={coming} room={room} />
      ) : (
        <Rows>
          {SOURCES.map(({ source, icon }) => (
            <Row
              key={source}
              icon={icon}
              label={t(`send.${source}`)}
              onPress={() => void addFiles(source)}
            />
          ))}
        </Rows>
      )}
      <Hint>{t("send.privacy")}</Hint>
    </Page>
  );
}

function Selection({
  files,
  coming,
  room,
}: {
  files: PickedFile[];
  coming: Arriving | null;
  room: Room | null;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const size = formatBytes(sizeOf(files));
  const tiles = tilesOf(files);
  const only = !coming && tiles.length === 1 ? tiles[0] : undefined;
  const open = (folder: { uri: string }) =>
    router.push({ pathname: "/folder", params: { id: folder.uri } });
  const about = (folder: FolderTile) =>
    `${t("common.files", { count: folder.files.length })}, ${formatBytes(folder.size)}`;

  if (only) {
    return (
      <Card style={local.card}>
        {"files" in only ? (
          <>
            <View style={[local.only, local.folder]}>
              <FolderSign size={120} />
            </View>
            <About
              name={only.name}
              detail={
                files.length > 1 ? t("send.arrivesAsZip", { size: about(only) }) : about(only)
              }
            />
            <View style={local.show}>
              <Row label={t("send.showContent")} onPress={() => open(only)} />
            </View>
          </>
        ) : (
          <>
            <Preview {...only} large named={false} style={local.only} />
            <About name={only.name} detail={size} />
          </>
        )}
        <View style={local.remove}>
          <RemoveFile file={only} ground={"files" in only ? "control" : "onPicture"} />
        </View>
      </Card>
    );
  }

  const askToRemoveAll = () =>
    Alert.alert(t("send.removeAllTitle"), t("send.removeAllText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("send.removeAll"), style: "destructive", onPress: () => removePicked(files) },
    ]);
  const total = coming ? coming.before + coming.total : files.length;
  // A folder has one place, whatever is in it.
  const waiting = !coming
    ? 0
    : coming.folder
      ? Number(files.length <= coming.before)
      : Math.min(Math.max(total - files.length, 0), MOST_WAITING);
  const detail = coming
    ? `${t("send.arrived", { done: coming.done, total: coming.total })}, ${formatBytes(coming.bytes)}`
    : room && room.left <= 0
      ? `${t("send.asZip", { size })}, ${t("send.limitReached")}`
      : room?.scarce
        ? `${t("send.asZip", { size })}, ${t("send.left", { count: room.left })}`
        : t("send.arrivesAsZip", { size });
  return (
    <>
      <View style={local.head}>
        <View style={styles.grow}>
          <Txt kind="section" heading>
            {t("common.files", { count: total })}
          </Txt>
          <Txt kind="label" color="muted">
            {detail}
          </Txt>
        </View>
        <Pressable
          onPress={coming ? cancelArriving : askToRemoveAll}
          hitSlop={12}
          accessibilityRole="button"
        >
          <Txt kind="headline" color="danger">
            {t(coming ? "common.cancel" : "send.removeAll")}
          </Txt>
        </Pressable>
      </View>
      {coming && (
        <View style={local.progress}>
          <ProgressBar thin part={coming.done / coming.total} />
          <Hint>{t("send.fromCloud")}</Hint>
        </View>
      )}
      <FileGrid
        files={tiles.map((tile) =>
          "files" in tile ? { ...tile, detail: about(tile), isFolder: true } : tile,
        )}
        waiting={waiting}
        corner={coming ? undefined : (tile) => <RemoveFile file={tile} />}
        onOpen={open}
      />
    </>
  );
}

function About({ name, detail }: { name: string; detail: string }) {
  return (
    <View style={local.about}>
      <Txt kind="headline" lines={2}>
        {name}
      </Txt>
      <Txt kind="label" color="muted">
        {detail}
      </Txt>
    </View>
  );
}

/** The menu of the system with the places more files can come from. */
function AddMenu({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const addFiles = useAddFiles();
  const button = <RoundButton icon={icons.plus} label={t("send.moreFiles")} disabled={disabled} />;
  if (disabled) return button;
  return (
    <MenuView
      actions={SOURCES.map(({ source }) => ({ id: source, title: t(`send.${source}`) }))}
      onPressAction={({ nativeEvent: { event } }) => void addFiles(event as Source)}
    >
      {button}
    </MenuView>
  );
}

const local = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 },
  progress: { gap: 10 },
  card: { padding: 10 },
  only: { height: 300, borderRadius: 16 },
  folder: { alignItems: "center", justifyContent: "center" },
  about: { paddingTop: 12, paddingBottom: 4, paddingHorizontal: 8, gap: 2 },
  // The row brings its own distance to the sides of the card.
  show: { marginHorizontal: -10, marginBottom: -10 },
  remove: { position: "absolute", top: 18, right: 18 },
});
