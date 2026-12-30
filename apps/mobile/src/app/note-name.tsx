import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { MAX_LABEL_LENGTH } from "@skysend/note-format";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { useStore } from "@/lib/store";
import { Button, Field, Hint } from "@/ui";
import { choiceOf, customTitle, useBlockText } from "@/ui/note-types";
import { Sheet } from "@/ui/page";
import { useColors } from "@/ui/theme";

/** The title of a block, which stands above it for whoever opens the note. */
export default function NoteName() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { nameOf } = useBlockText();
  const id = Number(useLocalSearchParams<{ block: string }>().block);
  const draft = useStore(noteDrafts).find((known) => known.id === id);
  // The format knows no templates, so without its name nobody could tell what the block is.
  const template = draft?.type === "password" && draft.template ? nameOf(draft.template) : null;
  useEffect(
    () => () => {
      if (template === null) return;
      editDrafts((drafts) =>
        drafts.map((known) =>
          known.id === id && known.type === "password" && !known.label?.trim()
            ? { ...known, label: template }
            : known,
        ),
      );
    },
    [id, template],
  );
  if (!draft) return null;
  const code = draft.type === "code";
  const rename = (name: string) =>
    editDrafts((drafts) =>
      drafts.map((known) =>
        known.id !== id
          ? known
          : known.type === "code"
            ? { ...known, title: name }
            : { ...known, label: name },
      ),
    );
  return (
    <Sheet title={t("note.rename")}>
      <Field
        autoFocus
        label={t(code ? "note.fileName" : "note.blockTitle")}
        placeholder={code ? "setup.sh" : nameOf(choiceOf(draft))}
        autoCapitalize={code ? "none" : "sentences"}
        maxLength={MAX_LABEL_LENGTH}
        clearButtonMode="while-editing"
        returnKeyType="done"
        value={customTitle(draft)}
        onChangeText={rename}
        onSubmitEditing={() => router.back()}
        style={{ backgroundColor: colors.card, minHeight: 56, borderRadius: 20 }}
      />
      <Hint>{t("note.renameHint")}</Hint>
      <Button title={t("common.done")} onPress={() => router.back()} />
    </Sheet>
  );
}
