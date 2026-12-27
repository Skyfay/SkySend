import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, View } from "react-native";
import { blocksToSend } from "@web/note-editor";
import { useServer } from "@/lib/config";
import { isOver, links } from "@/lib/links";
import { addBlock, noteDrafts, pickedFiles } from "@/lib/outgoing";
import type { Source } from "@/lib/picking";
import { useStore } from "@/lib/store";
import { Hint, icons, ItemRow, Rows, SectionTitle, styles, Tile } from "@/ui";
import { LinkRows } from "@/ui/link-row";
import { NoServer, OfflineNotice } from "@/ui/no-server";
import { TabPage } from "@/ui/page";
import { SmallPreview } from "@/ui/preview";
import { useSignIn } from "@/ui/sign-in";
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
          <Start services={config.enabledServices} />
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

function Start({ services }: { services: readonly string[] }) {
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
            onPress={pick("photos")}
          />
          <Tile
            icon={icons.camera}
            title={t("send.camera")}
            detail={t("send.cameraHint")}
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
            onPress={pick("files")}
          />
        )}
        {note}
      </View>
      {!withFiles && <Hint>{t("send.offFiles")}</Hint>}
      {!withNotes && <Hint>{t("send.offNote")}</Hint>}
      {picked.length > 0 && (
        <Rows>
          <ItemRow
            sign={<SmallPreview {...picked[0]!} />}
            title={t("send.selection")}
            detail={t("common.files", { count: picked.length })}
            onPress={() => router.push("/files")}
          />
        </Rows>
      )}
    </>
  );
}
