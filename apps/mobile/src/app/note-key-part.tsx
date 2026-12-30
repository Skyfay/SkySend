import { useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { KEY_PARTS } from "@/lib/notes";
import { icons, Row, Rows, SwitchRow } from "@/ui";
import { useCopy } from "@/ui/note-blocks";
import { Sheet } from "@/ui/page";
import { useDraft } from "@/ui/use-draft";

/** One part of a key: whether it goes into the note, and a way to keep it for oneself. */
export default function NoteKeyPart() {
  const { t } = useTranslation();
  const wanted = useLocalSearchParams<{ part: string }>().part;
  const part = KEY_PARTS.find((known) => known === wanted) ?? "publicKey";
  const { draft, edit } = useDraft("sshkey");
  const { copied, copy } = useCopy(draft?.[part] ?? "", part !== "publicKey");
  if (!draft) return null;
  const left = draft.leftOut ?? [];
  return (
    <Sheet title={t(`note.${part}`)}>
      <Rows>
        <SwitchRow
          key="in"
          icon={icons.note}
          label={t("note.inNote")}
          value={!left.includes(part)}
          onChange={(on) =>
            edit((old) => ({
              ...old,
              leftOut: KEY_PARTS.filter((known) => (known === part ? !on : left.includes(known))),
            }))
          }
        />
        <Row
          key="copy"
          icon={copied ? icons.check : icons.copy}
          label={copied ? t("common.copied") : t("note.copyPart")}
          after={null}
          onPress={copy}
        />
      </Rows>
    </Sheet>
  );
}
