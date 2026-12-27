/** The blocks of a note while it is written. Text is typed in place, the rest opens a sheet. */
import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { MAX_LABEL_LENGTH, MAX_PASSWORD_ENTRIES } from "@skysend/note-format";
import { languageLabel } from "@web/code-languages";
import type { DraftBlock } from "@web/note-editor";
import { Card, Icon, icons, styles, TextButton, Txt } from "./index";
import { Markdown } from "./markdown";
import { iconOf } from "./note-types";
import { isIOS, MONO, useColors } from "./theme";
import { editBlock } from "./use-draft";

type Of<T extends DraftBlock["type"]> = Extract<DraftBlock, { type: T }>;
export type BlockAction = "up" | "down" | "remove";

export function TextBlock({
  block,
  alone,
  grip,
  first,
  last,
  onAction,
}: {
  block: Of<"text">;
  /** The only block of the note, which invites to write. */
  alone: boolean;
  /** What to hold for dragging, since a long press on the text selects a word. */
  grip: ReactNode;
  first: boolean;
  last: boolean;
  onAction: (action: BlockAction) => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const [preview, setPreview] = useState(false);
  // Only a block that was just added takes the keyboard.
  const [fresh] = useState(block.text === "" && !block.label);
  const markdown = block.format === "markdown";
  return (
    <View>
      <View style={local.head}>
        <TextInput
          accessibilityLabel={t("note.title")}
          placeholder={t("note.title")}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          maxLength={MAX_LABEL_LENGTH}
          value={block.label ?? ""}
          onChangeText={(label) => editBlock(block.id, "text", (old) => ({ ...old, label }))}
          style={[local.title, { color: colors.text }]}
        />
        {grip}
        <MenuView
          actions={[
            { id: "markdown", title: t("note.markdown"), state: markdown ? "on" : "off" },
            ...(markdown
              ? [
                  {
                    id: "preview",
                    title: t("note.preview"),
                    state: preview ? "on" : "off",
                  } as const,
                ]
              : []),
            { id: "up", title: t("note.moveUp"), attributes: { disabled: first } },
            { id: "down", title: t("note.moveDown"), attributes: { disabled: last } },
            {
              id: "remove",
              title: t("common.delete"),
              titleColor: colors.danger,
              attributes: { destructive: true },
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "markdown") {
              setPreview(false);
              editBlock(block.id, "text", (old) => ({
                ...old,
                format: markdown ? "plain" : "markdown",
              }));
            } else if (event === "preview") setPreview(!preview);
            else if (event === "up" || event === "down" || event === "remove") onAction(event);
          }}
        >
          <View
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel={t("note.blockMenu", { type: t("note.types.text") })}
          >
            <Icon name={icons.more} size={20} color={colors.muted} />
          </View>
        </MenuView>
      </View>
      {preview ? (
        <View style={local.preview}>
          {block.text ? (
            <Markdown text={block.text} />
          ) : (
            <Txt color="muted">{t("note.previewEmpty")}</Txt>
          )}
        </View>
      ) : (
        <TextInput
          multiline
          scrollEnabled={false}
          autoFocus={fresh}
          accessibilityLabel={t("note.types.text")}
          placeholder={t(alone ? "note.write" : "note.types.text")}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          value={block.text}
          onChangeText={(text) => editBlock(block.id, "text", (old) => ({ ...old, text }))}
          style={[local.text, { color: colors.text, minHeight: alone ? 60 : 32 }]}
        />
      )}
    </View>
  );
}

/** The head of a card: what it is, its title, and a tap on the sign for its menu. */
function CardHead({
  type,
  title,
  onMenu,
  children,
}: {
  type: DraftBlock["type"];
  title: ReactNode;
  onMenu: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <View style={local.cardHead}>
      <Pressable
        onPress={onMenu}
        accessibilityRole="button"
        accessibilityLabel={t("note.blockMenu", { type: t(`note.types.${type}`) })}
        hitSlop={10}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <Icon name={iconOf(type)} size={18} color={colors.accentText} />
      </Pressable>
      <View style={styles.grow}>{title}</View>
      {children}
    </View>
  );
}

function CardTitle({ children }: { children: string }) {
  return (
    <Txt kind="headline" color="accentText" lines={1}>
      {children}
    </Txt>
  );
}

export function PasswordCard({ block, onMenu }: { block: Of<"password">; onMenu: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const open = (entry: number) =>
    router.push({ pathname: "/note-field", params: { block: block.id, entry } });
  const add = () => {
    editBlock(block.id, "password", (old) => ({
      ...old,
      entries: [...old.entries, { label: "", value: "" }],
    }));
    open(block.entries.length);
  };
  return (
    <Card>
      <CardHead
        type="password"
        onMenu={onMenu}
        title={
          <TextInput
            accessibilityLabel={t("note.blockTitle")}
            placeholder={t("note.types.password")}
            placeholderTextColor={colors.accentText}
            selectionColor={colors.accent}
            maxLength={MAX_LABEL_LENGTH}
            value={block.label ?? ""}
            onChangeText={(label) => editBlock(block.id, "password", (old) => ({ ...old, label }))}
            style={[local.cardTitle, { color: colors.accentText }]}
          />
        }
      />
      {block.entries.map((entry, index) => (
        <FieldRow
          key={index}
          name={
            entry.label ||
            t(entry.secret === false ? "note.fieldNumber" : "note.passwordNumber", {
              number: index + 1,
            })
          }
          value={entry.value}
          secret={entry.secret !== false}
          onPress={() => open(index)}
        />
      ))}
      {block.entries.length < MAX_PASSWORD_ENTRIES && (
        <Pressable
          onPress={add}
          accessibilityRole="button"
          style={({ pressed }) => [local.add, pressed && styles.pressed]}
        >
          <Icon name={icons.plus} size={18} color={colors.accentText} />
          <Txt kind="headline" color="accentText">
            {t("note.addEntry")}
          </Txt>
        </Pressable>
      )}
    </Card>
  );
}

function FieldRow({
  name,
  value,
  secret,
  onPress,
}: {
  name: string;
  value: string;
  secret: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const [shown, setShown] = useState(false);
  const hidden = secret && !shown && value !== "";
  return (
    <View style={[local.field, { borderBottomColor: colors.line }]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={hidden ? t("note.hidden", { name }) : `${name}, ${value}`}
        style={({ pressed }) => [local.fieldMain, pressed && styles.pressed]}
      >
        <Txt kind="small" color="muted" lines={1}>
          {name}
        </Txt>
        <Txt color={value ? "text" : "muted"} lines={1} style={hidden && local.dots}>
          {value === "" ? t("note.valuePlaceholder") : hidden ? "••••••••••" : value}
        </Txt>
      </Pressable>
      {secret && value !== "" && (
        <TextButton title={t(shown ? "note.hide" : "note.show")} onPress={() => setShown(!shown)} />
      )}
    </View>
  );
}

/** How much of the code its card shows. */
const CODE_LINES = 6;

export function CodeCard({ block, onMenu }: { block: Of<"code">; onMenu: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/note-code", params: { block: block.id } })}
      accessibilityRole="button"
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Card>
        <CardHead
          type="code"
          onMenu={onMenu}
          title={<CardTitle>{block.title || t("note.types.code")}</CardTitle>}
        >
          {block.language !== "auto" && (
            <Txt kind="label" color="muted">
              {languageLabel(block.language)}
            </Txt>
          )}
        </CardHead>
        <Text
          numberOfLines={CODE_LINES}
          style={[local.code, { color: block.code ? colors.text : colors.muted }]}
        >
          {/* A long file would take long to lay out, and only its start shows. */}
          {block.code.slice(0, 1000) || t("note.codePlaceholder")}
        </Text>
      </Card>
    </Pressable>
  );
}

export function KeyCard({ block, onMenu }: { block: Of<"sshkey">; onMenu: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const parts = (["publicKey", "privateKey", "passphrase"] as const).filter((part) => block[part]);
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/note-key", params: { block: block.id } })}
      accessibilityRole="button"
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Card>
        <CardHead
          type="sshkey"
          onMenu={onMenu}
          title={<CardTitle>{block.label || t("note.types.sshkey")}</CardTitle>}
        />
        <View style={local.key}>
          <Txt color={parts.length > 0 ? "text" : "muted"}>
            {parts.length > 0
              ? parts.map((part) => t(`note.${part}`)).join(", ")
              : t("note.about.sshkey")}
          </Txt>
          {block.publicKey !== "" && (
            <Text numberOfLines={1} style={[local.keyText, { color: colors.muted }]}>
              {block.publicKey}
            </Text>
          )}
        </View>
      </Card>
    </Pressable>
  );
}

const local = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", marginRight: -8 },
  title: { flex: 1, minHeight: 44, fontSize: 28, fontWeight: "700", padding: 0 },
  text: {
    fontSize: 17,
    lineHeight: 25,
    paddingHorizontal: 0,
    paddingTop: isIOS ? 0 : 2,
    paddingBottom: 8,
    textAlignVertical: "top",
  },
  preview: { minHeight: 60 },
  cardHead: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingTop: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  cardTitle: { fontSize: 17, fontWeight: "600", minHeight: 44, padding: 0 },
  field: {
    minHeight: 62,
    paddingLeft: 16,
    paddingRight: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fieldMain: { flex: 1, minHeight: 62, justifyContent: "center", gap: 1 },
  dots: { letterSpacing: 2 },
  add: {
    minHeight: 54,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  code: {
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 21,
    paddingHorizontal: 16,
    paddingBottom: 18,
    paddingTop: 2,
  },
  key: { paddingHorizontal: 16, paddingBottom: 18, gap: 4 },
  keyText: { fontFamily: MONO, fontSize: 13 },
});
