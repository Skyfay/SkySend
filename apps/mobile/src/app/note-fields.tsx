import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { MAX_LABEL_LENGTH, MAX_PASSWORD_ENTRIES, type PasswordEntry } from "@skysend/note-format";
import { Hint, IconButton, icons, INSET, Pill, RoundButton, Row, Rows, styles } from "@/ui";
import { LabeledInput } from "@/ui/inputs";
import { Sheet } from "@/ui/page";
import { MONO, useColors } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

/** A password block: its title and its fields, each with a name of its own. */
export default function NoteFields() {
  const { t } = useTranslation();
  const router = useRouter();
  const { draft, edit, remove } = useDraft("password");
  if (!draft) return null;
  const { entries } = draft;
  const change = (index: number, part: Partial<PasswordEntry>) =>
    edit((old) => ({
      ...old,
      entries: old.entries.map((known, i) => (i === index ? { ...known, ...part } : known)),
    }));
  const removeField = (index: number) => {
    if (entries.length > 1) {
      edit((old) => ({ ...old, entries: old.entries.filter((_, i) => i !== index) }));
      return;
    }
    router.back();
    remove();
  };
  return (
    <Sheet
      title={t("note.types.password")}
      right={<Pill title={t("common.done")} onPress={() => router.back()} />}
    >
      <Rows>
        <LabeledInput
          label={t("note.blockTitle")}
          placeholder={t("note.types.password")}
          maxLength={MAX_LABEL_LENGTH}
          value={draft.label ?? ""}
          onChangeText={(label) => edit((old) => ({ ...old, label }))}
        />
      </Rows>
      <Rows inset={INSET.plain}>
        {entries.map((entry, index) => (
          <EntryField
            key={index}
            entry={entry}
            number={index + 1}
            onChange={(part) => change(index, part)}
            onRemove={() => removeField(index)}
            onSuggest={() =>
              router.push({
                pathname: "/note-password",
                params: { block: draft.id, entry: index },
              })
            }
          />
        ))}
        {entries.length < MAX_PASSWORD_ENTRIES && (
          <Row
            key="add"
            color="accentText"
            icon={icons.plus}
            label={t("note.addEntry")}
            after={null}
            onPress={() =>
              edit((old) => ({ ...old, entries: [...old.entries, { label: "", value: "" }] }))
            }
          />
        )}
      </Rows>
      <Hint>{t("note.fieldsHint")}</Hint>
    </Sheet>
  );
}

/** The name of a field in small, and its value below it. */
function EntryField({
  entry,
  number,
  onChange,
  onRemove,
  onSuggest,
}: {
  entry: PasswordEntry;
  number: number;
  onChange: (part: Partial<PasswordEntry>) => void;
  onRemove: () => void;
  onSuggest: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const secret = entry.secret !== false;
  const name = t(secret ? "note.passwordNumber" : "note.fieldNumber", { number });
  // Only a new field opens the keyboard.
  const [fresh] = useState(entry.label === "" && entry.value === "");
  return (
    <View style={local.entry}>
      <View style={styles.grow}>
        <TextInput
          accessibilityLabel={t("note.fieldLabel")}
          placeholder={`${name}, ${t("note.fieldLabel")}`}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          value={entry.label}
          onChangeText={(label) => onChange({ label })}
          style={[local.name, { color: colors.muted }]}
        />
        <TextInput
          accessibilityLabel={entry.label || name}
          placeholder={t("note.value")}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          autoFocus={fresh}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          // It is no account of this app, so no keychain offers.
          textContentType="oneTimeCode"
          autoComplete="off"
          value={entry.value}
          onChangeText={(value) => onChange({ value })}
          style={[local.value, { color: colors.text }]}
        />
      </View>
      {secret && <IconButton icon={icons.wand} label={t("note.suggest")} onPress={onSuggest} />}
      <MenuView
        actions={[
          { id: "secret", title: t("note.sendHidden"), state: secret ? "on" : "off" },
          {
            id: "remove",
            title: t("note.removeField"),
            titleColor: colors.danger,
            attributes: { destructive: true },
          },
        ]}
        onPressAction={({ nativeEvent: { event } }) =>
          event === "remove" ? onRemove() : onChange({ secret: secret ? false : undefined })
        }
      >
        <RoundButton
          size={40}
          icon={icons.more}
          label={t("note.entryMenu", { name: entry.label || name })}
        />
      </MenuView>
    </View>
  );
}

const local = StyleSheet.create({
  entry: {
    minHeight: 72,
    paddingLeft: 18,
    paddingRight: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  name: { fontSize: 14, minHeight: 26, padding: 0 },
  value: { fontFamily: MONO, fontSize: 16, minHeight: 32, padding: 0 },
});
