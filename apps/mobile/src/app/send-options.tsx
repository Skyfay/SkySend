import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import { useServer } from "@/lib/config";
import { formatBytes } from "@/lib/format";
import { whenFree } from "@/lib/job";
import { measureNote } from "@/lib/notes";
import { noteDrafts, pickedFiles, sendPicked } from "@/lib/outgoing";
import { problemText } from "@/lib/problems";
import { useStore } from "@/lib/store";
import { sendNote } from "@/lib/transfer";
import { Button, Hint, Icon, icons, Sheet, styles, Txt, type IconName } from "@/ui";
import { useBlockText } from "@/ui/note-types";
import { ShareOptionRows, useOptions } from "@/ui/share-options";
import { useColors } from "@/ui/theme";

/** The last step before sending: how long the link works, how often, and with which password. */
export default function SendOptions() {
  const { kind } = useLocalSearchParams<{ kind: "file" | "note" }>();
  const { server, config } = useServer();
  if (!server || !config) return null;
  return kind === "note" ? (
    <NoteOptions server={server} config={config} />
  ) : (
    <FileOptions server={server} config={config} />
  );
}

type Props = { server: string; config: ServerConfig };

function FileOptions({ server, config }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  // The list is empty as soon as they are on their way, and the sheet still closes then.
  const [files] = useState(() => pickedFiles.get());
  const { values, change, options, ready } = useOptions(
    {
      expireOptions: config.fileExpireOptions,
      limitOptions: config.fileDownloadOptions,
      expireSec: config.fileDefaultExpire,
      limit: config.fileDefaultDownload,
    },
    config.forceFilePassword,
  );
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  const title = files.length === 1 ? files[0]!.name : t("common.files", { count: files.length });
  const send = () =>
    whenFree(() => {
      void sendPicked(server, config, title, options);
      router.dismissAll();
      router.push("/transfer");
    });
  return (
    <Sheet title={t("tab.send")}>
      <What
        icon={files.every(({ image }) => image) ? icons.photo : icons.file}
        title={title}
        detail={files.length > 1 ? t("send.asZip", { size }) : size}
      />
      <ShareOptionRows
        values={values}
        expireOptions={config.fileExpireOptions}
        limitOptions={config.fileDownloadOptions}
        limitLabel={t("send.downloads")}
        limitIcon={icons.receive}
        forcePassword={config.forceFilePassword}
        onChange={change}
      />
      <Button
        title={t("send.sendFiles", { count: files.length })}
        icon={icons.send}
        disabled={!ready || files.length === 0}
        onPress={send}
      />
      <Hint center>{t("send.encrypted")}</Hint>
    </Sheet>
  );
}

function NoteOptions({ server, config }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const { titleOf, typeOf } = useBlockText();
  const drafts = useStore(noteDrafts);
  const [busy, setBusy] = useState(false);
  const { values, change, options, ready } = useOptions(
    {
      expireOptions: config.noteExpireOptions,
      limitOptions: config.noteViewOptions,
      expireSec: config.noteDefaultExpire,
      limit: config.noteDefaultViews,
    },
    config.forceNotePassword,
  );
  const { blocks, tooLarge } = measureNote(drafts, config.noteMaxSize);
  const send = async () => {
    setBusy(true);
    try {
      const link = await sendNote(server, config, blocks, options);
      noteDrafts.set([]);
      router.dismissAll();
      router.push({ pathname: "/link/[id]", params: { id: link.id, fresh: "1" } });
    } catch (err) {
      setBusy(false);
      Alert.alert(t("transfer.failed"), problemText(err));
    }
  };
  const named = blocks[0];
  return (
    <Sheet title={t("tab.send")}>
      <What
        icon={icons.note}
        title={named ? titleOf(named) : t("common.note")}
        detail={[...new Set(blocks.map(typeOf))].join(", ")}
      />
      <ShareOptionRows
        values={values}
        expireOptions={config.noteExpireOptions}
        limitOptions={config.noteViewOptions}
        limitLabel={t("send.views")}
        limitIcon={icons.eye}
        forcePassword={config.forceNotePassword}
        onChange={change}
      />
      <Button
        title={t("send.sendNote")}
        icon={icons.send}
        busy={busy}
        disabled={!ready || blocks.length === 0 || tooLarge}
        onPress={() => void send()}
      />
      <Hint center>{t("send.encrypted")}</Hint>
    </Sheet>
  );
}

/** What is about to be sent. */
function What({ icon, title, detail }: { icon: IconName; title: string; detail: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <View style={[styles.badge, { width: 52, height: 52, backgroundColor: colors.soft }]}>
        <Icon name={icon} size={24} color={colors.accentText} />
      </View>
      <View style={styles.grow}>
        <Txt kind="headline" lines={1}>
          {title}
        </Txt>
        <Txt kind="label" color="muted" lines={1}>
          {detail}
        </Txt>
      </View>
    </View>
  );
}
