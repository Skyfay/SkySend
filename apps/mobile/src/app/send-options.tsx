import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import { useServer } from "@/lib/config";
import { formatBytes } from "@/lib/format";
import { whenFree } from "@/lib/job";
import { measureNote } from "@/lib/notes";
import { noteDrafts, pickedFiles, sendPicked } from "@/lib/outgoing";
import { offline } from "@/lib/network";
import { isSilence, noted, problemText } from "@/lib/problems";
import { refreshQuota } from "@/lib/quota";
import { useStore } from "@/lib/store";
import { sendNote } from "@/lib/transfer";
import { askAfterSilence } from "@/ui/ask-after-silence";
import { Button, Card, Hint, icons, ItemRow, Sign } from "@/ui";
import { useBlockText } from "@/ui/note-types";
import { Sheet } from "@/ui/page";
import { FilesPreview } from "@/ui/preview";
import { ShareOptionRows, useOptions } from "@/ui/share-options";

/** The last step before sending: how long the link works, how often, and with which password. */
export default function SendOptions() {
  const { kind } = useLocalSearchParams<{ kind: "file" | "note" }>();
  const { server, config } = useServer();
  if (!server || !config) return null;
  return kind === "note" ? (
    // After a change of the server its own options count.
    <NoteOptions key={server} server={server} config={config} />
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
  const { values, change, options, ready, offered } = useOptions(server, config, "file");
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  const title = files.length === 1 ? files[0]!.name : t("common.files", { count: files.length });
  const send = () =>
    whenFree(() => {
      void sendPicked(server, config, title, options).then((end) => {
        if (end === "silent") askAfterSilence(server, t("offline.notSent"), send);
      });
      router.dismissAll();
      router.push("/transfer");
    });
  return (
    <Sheet title={t("send.options")}>
      {files[0] && (
        <Card>
          <ItemRow
            sign={<FilesPreview files={files} />}
            title={title}
            detail={files.length > 1 ? t("send.asZip", { size }) : size}
          />
        </Card>
      )}
      <ShareOptionRows kind="file" values={values} offered={offered} onChange={change} />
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
  const { values, change, options, ready, offered } = useOptions(server, config, "note");
  const { blocks, tooLarge } = measureNote(drafts, config.noteMaxSize);
  const send = async () => {
    setBusy(true);
    try {
      const link = await noted("send-note", () => sendNote(server, config, blocks, options));
      noteDrafts.set([]);
      router.dismissAll();
      router.push({ pathname: "/link/[id]", params: { id: link.id, fresh: "1" } });
    } catch (err) {
      setBusy(false);
      void refreshQuota();
      if (isSilence(err) && !offline.get()) {
        askAfterSilence(server, t("offline.noteNotSent"), () => void send());
      } else {
        Alert.alert(t("transfer.failed"), problemText(err));
      }
    }
  };
  const named = blocks[0];
  return (
    <Sheet title={t("send.options")}>
      <Card>
        <ItemRow
          sign={<Sign icon={icons.note} />}
          title={named ? titleOf(named) : t("common.note")}
          detail={[...new Set(blocks.map(typeOf))].join(", ")}
        />
      </Card>
      <ShareOptionRows kind="note" values={values} offered={offered} onChange={change} />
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
