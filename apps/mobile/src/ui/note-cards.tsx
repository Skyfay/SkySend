/** The blocks of a note while it is written. Text is typed in place, the rest opens a sheet. */
import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { MAX_LABEL_LENGTH } from "@skysend/note-format";
import { languageLabel } from "@web/code-languages";
import type { DraftBlock } from "@web/note-editor";
import { isBlank, markdownBlocks } from "@/lib/notes";
import { removeBlock } from "@/lib/outgoing";
import { Card, Icon, IconButton, icons, RoundButton, styles, tap, Txt } from "./index";
import { Chip, Segments } from "./inputs";
import { Markdown } from "./markdown";
import { iconOf, SHEETS } from "./note-types";
import { MONO, useColors } from "./theme";
import { editBlock } from "./use-draft";

type Of<T extends DraftBlock["type"]> = Extract<DraftBlock, { type: T }>;

/** `onOrder` is left out while there is nothing to order. */
type Props<T extends DraftBlock["type"]> = { block: Of<T>; onOrder?: () => void };

/** `focus` lets a text that was just added take the keyboard. */
export function BlockCard({
  block,
  focus,
  onOrder,
}: {
  block: DraftBlock;
  focus: boolean;
  onOrder?: () => void;
}) {
  switch (block.type) {
    case "text":
      return <TextCard block={block} focus={focus} onOrder={onOrder} />;
    case "password":
      return <PasswordCard block={block} onOrder={onOrder} />;
    case "code":
      return <CodeCard block={block} onOrder={onOrder} />;
    case "sshkey":
      return <KeyCard block={block} onOrder={onOrder} />;
  }
}

/** The head of a card: what it is, its title and its menu. */
function CardHead({
  block,
  title,
  onOrder,
}: {
  block: DraftBlock;
  title: ReactNode;
  onOrder?: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <View style={local.head}>
      <Icon name={iconOf(block.type)} size={22} color={colors.text} />
      <View style={styles.grow}>{title}</View>
      {!isBlank(block) && (
        <MenuView
          actions={[
            ...(onOrder ? [{ id: "order", title: t("note.order") }] : []),
            {
              id: "remove",
              title: t("common.delete"),
              titleColor: colors.danger,
              attributes: { destructive: true },
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) =>
            event === "order" ? onOrder?.() : removeBlock(block.id)
          }
        >
          <RoundButton
            size={40}
            icon={icons.more}
            label={t("note.blockMenu", { type: t(`note.types.${block.type}`) })}
          />
        </MenuView>
      )}
    </View>
  );
}

const CardTitle = ({ children }: { children: string }) => (
  <Txt kind="headline" lines={1}>
    {children}
  </Txt>
);

/** A card that opens the sheet of its block. */
function OpeningCard({
  block,
  children,
}: {
  block: Exclude<DraftBlock, { type: "text" }>;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push({ pathname: SHEETS[block.type], params: { block: block.id } })}
      accessibilityRole="button"
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Card>{children}</Card>
    </Pressable>
  );
}

function TextCard({ block, focus, onOrder }: Props<"text"> & { focus: boolean }) {
  const { t } = useTranslation();
  const colors = useColors();
  const [preview, setPreview] = useState(false);
  const [fresh] = useState(focus && isBlank(block));
  const markdown = block.format === "markdown";
  const edit = (change: Partial<Of<"text">>) =>
    editBlock(block.id, "text", (old) => ({ ...old, ...change }));
  return (
    <Card>
      <CardHead
        block={block}
        onOrder={onOrder}
        title={
          <TextInput
            accessibilityLabel={t("note.blockTitle")}
            placeholder={t("note.types.text")}
            placeholderTextColor={colors.text}
            selectionColor={colors.accent}
            maxLength={MAX_LABEL_LENGTH}
            value={block.label ?? ""}
            onChangeText={(label) => edit({ label })}
            style={[local.title, { color: colors.text }]}
          />
        }
      />
      {markdown && preview ? (
        <View style={local.preview}>
          {block.text === "" ? (
            <Txt color="muted">{t("note.previewEmpty")}</Txt>
          ) : markdownBlocks([block])[0] ? (
            <Markdown text={block.text} />
          ) : (
            // Too long to show it, for whoever opens the note as well.
            <Txt>{block.text}</Txt>
          )}
        </View>
      ) : (
        <TextInput
          multiline
          scrollEnabled={false}
          autoFocus={fresh}
          accessibilityLabel={t("note.types.text")}
          placeholder={t("note.about.text")}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          {...(markdown ? { autoCapitalize: "none", autoCorrect: false } : {})}
          value={block.text}
          onChangeText={(text) => edit({ text })}
          style={[local.text, markdown && local.source, { color: colors.text }]}
        />
      )}
      <View style={local.foot}>
        <Segments
          values={[t("note.types.text"), t("note.markdown")]}
          index={markdown ? 1 : 0}
          onIndex={(index) => {
            setPreview(false);
            edit({ format: index === 1 ? "markdown" : "plain" });
          }}
        />
        {markdown && (
          <Chip
            label={t("note.preview")}
            on={preview}
            onPress={() => {
              tap();
              setPreview(!preview);
            }}
          />
        )}
      </View>
    </Card>
  );
}

function PasswordCard({ block, onOrder }: Props<"password">) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <OpeningCard block={block}>
      <CardHead
        block={block}
        onOrder={onOrder}
        title={<CardTitle>{block.label || t("note.types.password")}</CardTitle>}
      />
      {block.entries.map((entry, index) => (
        <View key={index}>
          <View style={[styles.line, local.inset, { backgroundColor: colors.line }]} />
          <FieldLine
            name={
              entry.label ||
              t(entry.secret === false ? "note.fieldNumber" : "note.passwordNumber", {
                number: index + 1,
              })
            }
            value={entry.value}
            secret={entry.secret !== false}
          />
        </View>
      ))}
    </OpeningCard>
  );
}

function FieldLine({ name, value, secret }: { name: string; value: string; secret: boolean }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const hidden = secret && !shown && value !== "";
  return (
    <View style={local.field}>
      <View
        style={styles.grow}
        accessible
        accessibilityLabel={hidden ? t("note.hidden", { name }) : `${name}, ${value}`}
      >
        <Txt kind="small" color="muted" lines={1}>
          {name}
        </Txt>
        <Txt color={value ? "text" : "muted"} lines={1} style={hidden && local.dots}>
          {value === "" ? t("note.valuePlaceholder") : hidden ? "••••••••••" : value}
        </Txt>
      </View>
      {secret && value !== "" && (
        <IconButton
          icon={shown ? icons.eyeOff : icons.eye}
          label={t(shown ? "common.hidePassword" : "common.showPassword")}
          onPress={() => setShown(!shown)}
        />
      )}
    </View>
  );
}

/** How much of the code its card shows. */
const CODE_LINES = 6;

function CodeCard({ block, onOrder }: Props<"code">) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <OpeningCard block={block}>
      <CardHead
        block={block}
        onOrder={onOrder}
        title={
          <>
            <CardTitle>{block.title || t("note.types.code")}</CardTitle>
            {block.language !== "auto" && (
              <Txt kind="small" color="muted">
                {languageLabel(block.language)}
              </Txt>
            )}
          </>
        }
      />
      <Text
        numberOfLines={CODE_LINES}
        style={[local.code, { color: block.code ? colors.text : colors.muted }]}
      >
        {/* A long file would take long to lay out, and only its start shows. */}
        {block.code.slice(0, 1000) || t("note.codePlaceholder")}
      </Text>
    </OpeningCard>
  );
}

function KeyCard({ block, onOrder }: Props<"sshkey">) {
  const { t } = useTranslation();
  const colors = useColors();
  const parts = (["publicKey", "privateKey", "passphrase"] as const).filter((part) => block[part]);
  return (
    <OpeningCard block={block}>
      <CardHead
        block={block}
        onOrder={onOrder}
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
    </OpeningCard>
  );
}

const local = StyleSheet.create({
  head: {
    minHeight: 56,
    paddingLeft: 18,
    paddingRight: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  title: { fontSize: 17, fontWeight: "600", minHeight: 44, padding: 0 },
  text: {
    minHeight: 104,
    fontSize: 17,
    lineHeight: 25,
    paddingHorizontal: 18,
    paddingTop: 2,
    paddingBottom: 14,
    textAlignVertical: "top",
  },
  source: { fontFamily: MONO, fontSize: 15, lineHeight: 23 },
  preview: { minHeight: 104, paddingHorizontal: 18, paddingTop: 2, paddingBottom: 14 },
  foot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  inset: { marginLeft: 56 },
  field: {
    minHeight: 62,
    paddingLeft: 56,
    paddingRight: 8,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dots: { letterSpacing: 2 },
  code: {
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 21,
    paddingHorizontal: 18,
    paddingBottom: 18,
  },
  key: { paddingLeft: 56, paddingRight: 18, paddingBottom: 18, gap: 4 },
  keyText: { fontFamily: MONO, fontSize: 13 },
});
