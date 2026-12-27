import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, View } from "react-native";
import { blocksToSend } from "@web/note-editor";
import { useServer } from "@/lib/config";
import { isOver, links } from "@/lib/links";
import { useQuota } from "@/lib/quota";
import { addBlock, noteDrafts, pickedFiles, removePicked } from "@/lib/outgoing";
import type { Source } from "@/lib/picking";
import { useStore } from "@/lib/store";
import { Card, Hint, icons, ItemRow, SectionTitle, styles, Tile } from "@/ui";
import { LinkRows } from "@/ui/link-row";
import { NoServer, OfflineNotice } from "@/ui/no-server";
import { TabPage } from "@/ui/page";
import { FilesPreview } from "@/ui/preview";
import { QuotaCard } from "@/ui/quota-card";
import { useSignIn } from "@/ui/sign-in";
import { SwipeRow } from "@/ui/swipe-row";
import { useColors } from "@/ui/theme";
import { useAddFiles } from "@/ui/use-add-files";
import { useNow } from "@/ui/use-now";

/** How many of the last links the page shows. */
const LAST = 3;

/** The start page: what to send, and what was sent last. */
export default function Send() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, config, failed } = useServer();
  const now = useNow(30_000);
  const active = useStore(links).filter((link) => !isOver(link, now));
  const signIn = useSignIn(
    server,
    config,
    !!config && (config.oidcProtectFiles || config.oidcProtectNotes),
  );
  const quota = useQuota(server, config);
  if (!server) return null;
  return (
    <TabPage title={t("send.what")} server>
      {failed ? (
        <NoServer server={server} />
      ) : !config ? (
        <ActivityIndicator color={colors.accentText} style={{ padding: 32 }} />
      ) : (
        <>
          <OfflineNotice />
          {signIn.notice}
          <Start services={config.enabledServices} full={quota !== null && quota.remaining <= 0} />
          {quota && <QuotaCard quota={quota} />}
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
  const drafts = blocksToSend(useStore(noteDrafts)).length;
  const addFiles = useAddFiles();
  const [withFiles, withNotes] = [services.includes("file"), services.includes("note")];

  const pick = (source: Source) => () =>
    void addFiles(source).then((added) => added && router.push("/files"));
  const write = () => {
    // A note starts with a text, so someone can type at once.
    if (noteDrafts.get().length === 0) addBlock("text");
    router.push("/note");
  };
  const note = withNotes && (
    <Tile
      icon={icons.note}
      title={t("common.note")}
      detail={t(drafts > 0 ? "send.draft" : "send.noteText")}
      onPress={write}
    />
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
            onPress={pick("photos")}
          />
          <Tile
            icon={icons.camera}
            title={t("send.camera")}
            detail={t("send.cameraHint")}
            disabled={full}
            onPress={pick("camera")}
          />
        </View>
      )}
      <View style={[styles.tiles, { marginTop: -4 }]}>
        {withFiles && (
          <Tile
            icon={icons.folder}
            title={t("send.files")}
            detail={t("send.filesHint")}
            disabled={full}
            onPress={pick("files")}
          />
        )}
        {note}
      </View>
      {!withFiles && <Hint>{t("send.offFiles")}</Hint>}
      {!withNotes && <Hint>{t("send.offNote")}</Hint>}
      {picked.length > 0 && (
        <Card>
          <SwipeRow onDelete={() => removePicked(picked)}>
            <ItemRow
              sign={<FilesPreview files={picked} />}
              title={t("send.selection")}
              detail={t("common.files", { count: picked.length })}
              onPress={() => router.push("/files")}
            />
          </SwipeRow>
        </Card>
      )}
    </>
  );
}
