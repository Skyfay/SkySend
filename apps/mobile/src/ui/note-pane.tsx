import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import type { DraftBlock } from "@web/note-editor";
import { formatBytes } from "@/lib/format";
import { measureNote } from "@/lib/notes";
import { problemText } from "@/lib/problems";
import { sendNote } from "@/lib/transfer";
import { Button, Hint, icons } from "./index";
import { NoteEditor } from "./note-editor";
import { ShareOptionRows, useOptions } from "./share-options";

/** The note half of the send tab: blocks of any type in any order, sent as one note. */
export function NotePane({ server, config }: { server: string; config: ServerConfig }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [drafts, setDrafts] = useState<DraftBlock[]>([]);
  const [busy, setBusy] = useState(false);
  const { values, change, options, ready } = useOptions(
    config.noteDefaultExpire,
    config.noteDefaultViews,
    config.forceNotePassword,
  );

  if (!config.enabledServices.includes("note")) return <Hint>{t("send.offNote")}</Hint>;

  const { blocks, bytes, tooLarge } = measureNote(drafts, config.noteMaxSize);
  const send = async () => {
    setBusy(true);
    try {
      const link = await sendNote(server, config, blocks, options);
      setDrafts([]);
      change({ password: "", usePassword: false });
      router.push({ pathname: "/link/[id]", params: { id: link.id, fresh: "1" } });
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <NoteEditor drafts={drafts} onChange={setDrafts} />
      {drafts.length > 0 && (
        <>
          {bytes > 0 && (
            <Hint danger={tooLarge}>
              {t(tooLarge ? "note.tooLarge" : "note.size", {
                size: formatBytes(bytes),
                max: formatBytes(config.noteMaxSize),
              })}
            </Hint>
          )}
          <ShareOptionRows
            values={values}
            expireOptions={config.noteExpireOptions}
            limitOptions={config.noteViewOptions}
            limitLabel={t("send.views")}
            forcePassword={config.forceNotePassword}
            onChange={change}
          />
          <Button
            title={t("send.sendNote")}
            icon={icons.send}
            busy={busy}
            disabled={!ready || blocks.length === 0 || tooLarge || config.oidcProtectNotes}
            onPress={() => void send()}
          />
        </>
      )}
      {config.oidcProtectNotes && <Hint danger>{t("send.signIn")}</Hint>}
    </>
  );
}
