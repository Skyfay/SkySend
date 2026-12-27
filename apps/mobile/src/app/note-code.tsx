import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CODE_LANGUAGES } from "@web/code-languages";
import { Rows, Sheet, TextButton } from "@/ui";
import { CodeInput, LabeledInput } from "@/ui/inputs";
import { ChoiceRow } from "@/ui/share-options";
import { useDraft } from "@/ui/use-draft";

/** A code block: its name, its language and the code. */
export default function NoteCode() {
  const { t } = useTranslation();
  const router = useRouter();
  const { draft, edit, remove } = useDraft("code");
  const [fresh] = useState(draft?.code === "");
  if (!draft) return null;
  return (
    <Sheet title={t("note.types.code")} done={t("common.done")}>
      <Rows>
        <LabeledInput
          key="name"
          mono
          label={t("note.fileName")}
          placeholder="setup.sh"
          value={draft.title}
          onChangeText={(title) => edit((old) => ({ ...old, title }))}
        />
        <ChoiceRow
          key="language"
          label={t("note.language")}
          value={draft.language}
          choices={CODE_LANGUAGES.map(({ value, label }) => ({
            value: value as string,
            label: value === "auto" ? t("note.languageAuto") : label,
          }))}
          onChange={(language) => edit((old) => ({ ...old, language }))}
        />
      </Rows>
      <CodeInput
        autoFocus={fresh}
        accessibilityLabel={t("note.types.code")}
        placeholder={t("note.codePlaceholder")}
        value={draft.code}
        onChangeText={(code) => edit((old) => ({ ...old, code }))}
      />
      <TextButton
        color="danger"
        title={t("note.removeBlock")}
        onPress={() => {
          router.back();
          remove();
        }}
      />
    </Sheet>
  );
}
