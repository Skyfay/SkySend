import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { MAX_LABEL_LENGTH } from "@skysend/note-format";
import { entryOf, FIELD_NAMES } from "@/lib/note-templates";
import type { DraftEntry } from "@/lib/notes";
import { Field, INSET, Row, Rows, SwitchRow, tap } from "@/ui";
import { Chip, chips } from "@/ui/inputs";
import { focusField } from "@/ui/note-focus";
import { Sheet } from "@/ui/page";
import { useColors } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

/** What a field is called, and whether it is a secret. */
export default function NoteField() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const index = Number(useLocalSearchParams<{ entry: string }>().entry);
  const { draft, edit, remove } = useDraft("password");
  const entry = draft?.entries[index];
  if (!draft || !entry) return null;
  const change = (part: Partial<DraftEntry>) =>
    edit((old) => ({
      ...old,
      entries: old.entries.map((known, i) => (i === index ? { ...known, ...part } : known)),
    }));
  const names = FIELD_NAMES.map((field) => entryOf(field, t));
  const known = names.some(({ label }) => label === entry.label);
  const removeField = () => {
    router.back();
    // A block of fields without any would be nothing.
    if (draft.entries.length === 1) remove();
    else edit((old) => ({ ...old, entries: old.entries.filter((_, i) => i !== index) }));
  };
  return (
    <Sheet title={t("note.whatIs")}>
      <View style={chips}>
        {names.map(({ label, secret, example }) => (
          <Chip
            key={label}
            label={label}
            on={label === entry.label}
            onPress={() => {
              tap();
              change({ label, secret, example });
              router.back();
              focusField(draft.id, index, true);
            }}
          />
        ))}
      </View>
      <Field
        label={t("note.ownName")}
        placeholder={t("note.ownName")}
        autoCapitalize="sentences"
        maxLength={MAX_LABEL_LENGTH}
        returnKeyType="done"
        value={known ? "" : entry.label}
        onChangeText={(label) => change({ label, example: undefined })}
        onSubmitEditing={() => router.back()}
        style={{ backgroundColor: colors.card, minHeight: 56, borderRadius: 20 }}
      />
      <Rows inset={INSET.plain}>
        <SwitchRow
          key="secret"
          label={t("note.sendHidden")}
          detail={t("note.fieldsHint")}
          value={entry.secret !== false}
          onChange={(secret) => change({ secret: secret ? undefined : false })}
        />
        <Row
          key="remove"
          color="danger"
          label={t("note.removeField")}
          after={null}
          onPress={removeField}
        />
      </Rows>
    </Sheet>
  );
}
