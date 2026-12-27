import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet } from "react-native";
import type { PasswordEntry } from "@skysend/note-format";
import { copySecret, copyText } from "@/lib/clipboard";
import { Icon, IconButton, icons, Rows, Sheet, styles, SwitchRow, TextButton, Txt } from "@/ui";
import { LabeledInput } from "@/ui/inputs";
import { useColors } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

/** One field of a password block. */
export default function NoteField() {
  const { t } = useTranslation();
  const router = useRouter();
  const { block, entry: at } = useLocalSearchParams<{ block: string; entry: string }>();
  const index = Number(at);
  const { draft, edit, remove } = useDraft("password");
  const entry = draft?.entries[index];
  // Only a new field opens the keyboard.
  const [fresh] = useState(entry?.label === "" && entry.value === "");
  const [copied, setCopied] = useState(false);
  if (!entry) return null;
  const secret = entry.secret !== false;
  const change = (part: Partial<PasswordEntry>) =>
    edit((old) => ({
      ...old,
      entries: old.entries.map((known, i) => (i === index ? { ...known, ...part } : known)),
    }));
  const removeField = () => {
    router.back();
    if (draft.entries.length === 1) remove();
    else edit((old) => ({ ...old, entries: old.entries.filter((_, i) => i !== index) }));
  };
  return (
    <Sheet title={t("note.field")} done={t("common.done")}>
      <Rows>
        <LabeledInput
          key="label"
          label={t("note.fieldLabel")}
          placeholder={t("common.password")}
          autoFocus={fresh}
          value={entry.label}
          onChangeText={(label) => change({ label })}
        />
        <LabeledInput
          key="value"
          mono
          label={t("note.value")}
          placeholder={t("note.valuePlaceholder")}
          // It is no account of this app, so no keychain offers.
          textContentType="oneTimeCode"
          autoComplete="off"
          value={entry.value}
          onChangeText={(value) => {
            setCopied(false);
            change({ value });
          }}
          after={
            entry.value !== "" && (
              <IconButton
                icon={copied ? icons.check : icons.copy}
                label={t(copied ? "common.copied" : "link.copy")}
                onPress={() =>
                  void (secret ? copySecret : copyText)(entry.value).then(() => setCopied(true))
                }
              />
            )
          }
        />
      </Rows>
      {secret && (
        <Suggest
          onPress={() => router.push({ pathname: "/note-password", params: { block, entry: at } })}
        />
      )}
      <Rows>
        <SwitchRow
          key="secret"
          label={t("note.sendHidden")}
          detail={t("note.sendHiddenText")}
          value={secret}
          onChange={(on) => change({ secret: on ? undefined : false })}
        />
      </Rows>
      <TextButton color="danger" title={t("note.removeField")} onPress={removeField} />
    </Sheet>
  );
}

function Suggest({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        local.suggest,
        { backgroundColor: colors.soft },
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icons.wand} size={20} color={colors.accentText} />
      <Txt kind="headline" color="accentText" style={local.text}>
        {t("note.suggest")}
      </Txt>
    </Pressable>
  );
}

const local = StyleSheet.create({
  suggest: {
    minHeight: 58,
    borderRadius: 26,
    borderCurve: "continuous",
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  text: { flexShrink: 1 },
});
