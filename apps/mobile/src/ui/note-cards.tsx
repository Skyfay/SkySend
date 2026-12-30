/** The blocks of a note while it is written. Everything is typed right in the cards. */
import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import { MAX_PASSWORD_ENTRIES } from "@skysend/note-format";
import { CODE_LANGUAGES, languageLabel } from "@web/code-languages";
import { nextEntry } from "@/lib/note-templates";
import {
  CODE_LINES,
  markdownBlocks,
  startOfCode,
  type DraftEntry,
  type KeyPart,
  type NoteDraft,
} from "@/lib/notes";
import { removeBlock } from "@/lib/outgoing";
import { Button, Card, Icon, IconButton, icons, styles, tap, Txt } from "./index";
import { Chip, Segments } from "./inputs";
import { Markdown } from "./markdown";
import { focusField, useFieldFocus, type Input } from "./note-focus";
import { cardStyles, DOTS, KindSign, Well } from "./note-parts";
import { choiceOf, customTitle, useBlockText } from "./note-types";
import { isIOS, MONO, useColors } from "./theme";
import { useDragGesture, type BlockDrag } from "./use-block-drag";
import { editBlock, type Draft } from "./use-draft";

/** What a card can ask its page for. */
export interface CardActions {
  /** Nothing is there yet but this empty text, which has nothing to change. */
  fresh: boolean;
  drag: BlockDrag;
  /** Left out while there is nothing to order. */
  onOrder?: () => void;
}

export function BlockCard({ block, ...actions }: { block: NoteDraft } & CardActions) {
  switch (block.type) {
    case "text":
      return <TextCard block={block} {...actions} />;
    case "password":
      return <PasswordCard block={block} {...actions} />;
    case "code":
      return <CodeCard block={block} {...actions} />;
    case "sshkey":
      return <KeyCard block={block} {...actions} />;
  }
}

/** A card with its head: the sign and the title, held to move the card, and what else it can do. */
function BlockFrame({
  block,
  detail,
  fresh,
  drag,
  onOrder,
  children,
}: CardActions & { block: NoteDraft; detail?: ReactNode; children: ReactNode }) {
  const { headOf, nameOf } = useBlockText();
  const kind = nameOf(choiceOf(block));
  const title = customTitle(block);
  const hold = useDragGesture(drag, block.id, { afterMs: 300, enabled: onOrder !== undefined });
  return (
    <Card>
      <View style={local.head}>
        <GestureDetector gesture={hold}>
          <View style={cardStyles.head} collapsable={false}>
            <KindSign choice={choiceOf(block)} />
            <View style={styles.grow}>
              <Txt kind="headline" lines={2} heading>
                {headOf(block)}
              </Txt>
              {/* A template is a title already, so only another one needs to say what it is. */}
              {title !== "" && title !== kind && (
                <Txt kind="label" color="muted" lines={1}>
                  {kind}
                </Txt>
              )}
            </View>
          </View>
        </GestureDetector>
        {detail}
        {!fresh && <CardMenu block={block} onOrder={onOrder} />}
      </View>
      {children}
    </Card>
  );
}

function CardMenu({ block, onOrder }: { block: NoteDraft; onOrder?: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { titleOf } = useBlockText();
  const params = { block: block.id };
  const actions = {
    rename: () => router.push({ pathname: "/note-name", params }),
    key: () => router.push({ pathname: "/note-key", params }),
    order: () => onOrder?.(),
    remove: () => removeBlock(block.id),
  };
  const hasKey = block.type === "sshkey" && Boolean(block.publicKey || block.privateKey);
  return (
    <MenuView
      actions={[
        { id: "rename", title: t("note.rename"), image: "pencil" },
        ...(hasKey
          ? [{ id: "key", title: t("note.keyAgain"), image: "arrow.clockwise" as const }]
          : []),
        ...(onOrder
          ? [{ id: "order", title: t("note.order"), image: "arrow.up.arrow.down" as const }]
          : []),
        {
          id: "remove",
          title: t("common.delete"),
          titleColor: colors.danger,
          image: "trash",
          attributes: { destructive: true },
        },
      ]}
      onPressAction={({ nativeEvent: { event } }) => {
        Keyboard.dismiss();
        actions[event as keyof typeof actions]();
      }}
    >
      <View
        style={styles.iconButton}
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("note.blockMenu", { type: titleOf(block) })}
      >
        <Icon name={icons.more} size={22} color={colors.muted} />
      </View>
    </MenuView>
  );
}

function TextCard({ block, ...actions }: { block: Draft<"text"> } & CardActions) {
  const { t } = useTranslation();
  const colors = useColors();
  const input = useRef<Input>(null);
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState(false);
  useFieldFocus(input, block.id);
  const markdown = block.format === "markdown";
  const edit = (change: Partial<Draft<"text">>) =>
    editBlock(block.id, "text", (old) => ({ ...old, ...change }));
  return (
    <BlockFrame block={block} {...actions}>
      <View style={cardStyles.wells}>
        <Well focused={focused}>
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
              ref={input}
              multiline
              scrollEnabled={false}
              accessibilityLabel={t("note.types.text")}
              placeholder={t("note.write")}
              placeholderTextColor={colors.muted}
              selectionColor={colors.accent}
              {...(markdown ? { autoCapitalize: "none", autoCorrect: false } : {})}
              value={block.text}
              onChangeText={(text) => edit({ text })}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              style={[local.text, markdown && cardStyles.mono, { color: colors.text }]}
            />
          )}
        </Well>
        {!actions.fresh && (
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
        )}
      </View>
    </BlockFrame>
  );
}

function PasswordCard({ block, ...actions }: { block: Draft<"password"> } & CardActions) {
  const { t } = useTranslation();
  const count = block.entries.length;
  const add = () => {
    tap();
    editBlock(block.id, "password", (old) => ({
      ...old,
      entries: [...old.entries, nextEntry(old.entries, t)],
    }));
    focusField(block.id, count);
  };
  return (
    <BlockFrame block={block} {...actions}>
      <View style={cardStyles.wells}>
        {block.entries.map((entry, index) => (
          <EntryWell
            key={index}
            block={block.id}
            entry={entry}
            index={index}
            last={index === count - 1}
          />
        ))}
        {count < MAX_PASSWORD_ENTRIES && (
          <Pressable
            onPress={add}
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 8 }}
            style={({ pressed }) => [local.addField, pressed && styles.pressed]}
          >
            <PlusWord text={t("note.addEntry")} />
          </Pressable>
        )}
      </View>
    </BlockFrame>
  );
}

function PlusWord({ text }: { text: string }) {
  return (
    <>
      <Icon name={icons.plus} size={17} color={useColors().accentText} />
      <Txt kind="label" color="accentText" style={local.strong}>
        {text}
      </Txt>
    </>
  );
}

/** The name of a field in small, which opens what there is to change about it. */
function FieldName({
  name,
  focused,
  onPress,
}: {
  name: string;
  focused: boolean;
  onPress?: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const color = focused ? "accentText" : "muted";
  const text = (
    <Txt kind="small" color={color} lines={1} style={local.shrink}>
      {name}
    </Txt>
  );
  if (!onPress) return <View style={local.name}>{text}</View>;
  return (
    <Pressable
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
      hitSlop={{ top: 6, left: 14, right: 14 }}
      accessibilityRole="button"
      accessibilityLabel={t("note.entryMenu", { name })}
      style={({ pressed }) => [local.name, local.ownWidth, pressed && styles.pressed]}
    >
      {text}
      <Icon name={icons.down} size={12} color={colors[color]} />
    </Pressable>
  );
}

function EntryWell({
  block,
  entry,
  index,
  last,
}: {
  block: number;
  entry: DraftEntry;
  index: number;
  last: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const input = useRef<Input>(null);
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const readable = useReadable(focused);
  useFieldFocus(input, block, index);
  const secret = entry.secret !== false;
  const name =
    entry.label || t(secret ? "note.passwordNumber" : "note.fieldNumber", { number: index + 1 });
  const params = { block, entry: index };
  return (
    <Well focused={focused}>
      <View style={cardStyles.line}>
        <View style={styles.grow}>
          <FieldName
            name={name}
            focused={focused}
            onPress={() => router.push({ pathname: "/note-field", params })}
          />
          <TextInput
            ref={input}
            accessibilityLabel={name}
            placeholder={
              entry.example && !secret
                ? t("note.example", { example: entry.example })
                : t("note.enter")
            }
            placeholderTextColor={colors.muted}
            selectionColor={colors.accent}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            // It is no account of this app, so no keychain offers.
            textContentType="oneTimeCode"
            autoComplete="off"
            secureTextEntry={secret && !readable && !shown && entry.value !== ""}
            returnKeyType={last ? "done" : "next"}
            submitBehavior={last ? "blurAndSubmit" : "submit"}
            onSubmitEditing={() => !last && focusField(block, index + 1)}
            value={entry.value}
            onChangeText={(value) =>
              editBlock(block, "password", (old) => ({
                ...old,
                entries: old.entries.map((known, i) => (i === index ? { ...known, value } : known)),
              }))
            }
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={[local.value, { color: colors.text }]}
          />
        </View>
        {secret && entry.value === "" && (
          <Pressable
            onPress={() => {
              Keyboard.dismiss();
              router.push({ pathname: "/note-password", params });
            }}
            hitSlop={6}
            accessibilityRole="button"
            style={({ pressed }) => [
              local.generate,
              { backgroundColor: colors.card },
              pressed && styles.pressed,
            ]}
          >
            <Txt kind="label" color="accentText" style={local.strong}>
              {t("note.keyGenerate")}
            </Txt>
          </Pressable>
        )}
        {secret && entry.value !== "" && (
          <EyeButton shown={shown} onPress={() => setShown(!shown)} />
        )}
      </View>
    </Well>
  );
}

/**
 * Whether a secret shows because someone is typing it. iOS empties a hidden field as soon as
 * someone types in it again, so there it shows as long as the field is in use. Android leaves a
 * field in use after the keyboard was closed, so there the secret hides together with it.
 */
function useReadable(focused: boolean): boolean {
  const keyboard = useKeyboardState((state) => state.isVisible);
  return focused && (isIOS || keyboard);
}

function EyeButton({ shown, onPress }: { shown: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={shown ? icons.eyeOff : icons.eye}
      label={t(shown ? "common.hidePassword" : "common.showPassword")}
      onPress={onPress}
    />
  );
}

function CodeCard({ block, ...actions }: { block: Draft<"code"> } & CardActions) {
  const { t } = useTranslation();
  const colors = useColors();
  const input = useRef<Input>(null);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  useFieldFocus(input, block.id);
  // Someone who pasted a long file still types in it, so it folds only once they are done.
  const long = open || focused ? null : startOfCode(block.code);
  return (
    <BlockFrame block={block} {...actions} detail={<Language block={block} />}>
      <View style={cardStyles.wells}>
        <Well focused={focused}>
          {long ? (
            <Text
              numberOfLines={CODE_LINES}
              onPress={() => setOpen(true)}
              style={[cardStyles.code, { color: colors.text }]}
            >
              {long.start}
            </Text>
          ) : (
            <TextInput
              ref={input}
              multiline
              scrollEnabled={false}
              accessibilityLabel={t("note.types.code")}
              placeholder={t("note.codePlaceholder")}
              placeholderTextColor={colors.muted}
              selectionColor={colors.accent}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              value={block.code}
              onChangeText={(code) => editBlock(block.id, "code", (old) => ({ ...old, code }))}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              style={[cardStyles.code, local.source, { color: colors.text }]}
            />
          )}
        </Well>
        {long && <AllLines lines={long.lines} onPress={() => setOpen(true)} />}
      </View>
    </BlockFrame>
  );
}

/** Opens the rest of a long code. */
export function AllLines({ lines, onPress }: { lines: number; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [local.allLines, pressed && styles.pressed]}
    >
      <Txt kind="label" color="accentText" style={local.strong}>
        {t("note.allLines", { number: lines })}
      </Txt>
    </Pressable>
  );
}

function Language({ block }: { block: Draft<"code"> }) {
  const { t } = useTranslation();
  const colors = useColors();
  const nameOf = (value: string) =>
    value === "auto" ? t("note.languageAuto") : languageLabel(value);
  return (
    <MenuView
      actions={CODE_LANGUAGES.map(({ value }) => ({
        id: value,
        title: nameOf(value),
        state: value === block.language ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        tap();
        editBlock(block.id, "code", (old) => ({ ...old, language: event }));
      }}
    >
      <View
        style={local.language}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${t("note.language")}, ${nameOf(block.language)}`}
      >
        <Txt kind="label" color="muted" lines={1}>
          {nameOf(block.language)}
        </Txt>
        <Icon name={icons.down} size={12} color={colors.muted} />
      </View>
    </MenuView>
  );
}

/** What a key is, as far as its public part says so. */
export function algorithmOf(publicKey: string, made = false): string | null {
  if (publicKey.startsWith("ssh-ed25519")) return "Ed25519";
  if (publicKey.startsWith("ssh-rsa")) return made ? "RSA 4096" : "RSA";
  return null;
}

function KeyCard({ block, ...actions }: { block: Draft<"sshkey"> } & CardActions) {
  const { t } = useTranslation();
  const router = useRouter();
  const empty = !block.publicKey && !block.privateKey;
  const algorithm = algorithmOf(block.publicKey.trimStart(), block.made);
  return (
    <BlockFrame
      block={block}
      {...actions}
      detail={
        algorithm && (
          <Txt kind="label" color="muted" lines={1}>
            {algorithm}
          </Txt>
        )
      }
    >
      <View style={cardStyles.wells}>
        {empty && (
          <>
            <Button
              kind="plain"
              title={t("note.keyMake")}
              onPress={() => {
                Keyboard.dismiss();
                router.push({ pathname: "/note-key", params: { block: block.id } });
              }}
            />
            <Txt kind="label" color="muted" style={local.own}>
              {t("note.keyOwn")}
            </Txt>
          </>
        )}
        <KeyWell block={block} part="publicKey" placeholder="ssh-ed25519 AAAA…" />
        <KeyWell block={block} part="privateKey" placeholder="-----BEGIN …" />
        {(!block.made || block.passphrase !== "") && (
          <KeyWell block={block} part="passphrase" placeholder={t("note.enter")} />
        )}
      </View>
    </BlockFrame>
  );
}

/** A part of a key. Many lines long, so it shows as one until someone pastes another one. */
function KeyWell({
  block,
  part,
  placeholder,
}: {
  block: Draft<"sshkey">;
  part: KeyPart;
  placeholder: string;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(false);
  const value = block[part];
  const secret = part !== "publicKey";
  const left = block.leftOut?.includes(part) ?? false;
  const label = t(
    value === "" && part === "passphrase" ? "note.passphraseOptional" : `note.${part}`,
  );
  const openPart = () =>
    router.push({ pathname: "/note-key-part", params: { block: block.id, part } });
  const typing = !block.made && (value === "" || editing || focused);
  const readable = useReadable(focused);
  // A field of several lines cannot hide what is in it, so it is left with the keyboard.
  const leave = part === "privateKey" && focused && !isIOS && value !== "";
  useEffect(() => {
    if (!leave) return;
    const hidden = Keyboard.addListener("keyboardDidHide", () => Keyboard.dismiss());
    return () => hidden.remove();
  }, [leave]);
  return (
    <Well focused={focused} style={left && styles.dim}>
      <View style={cardStyles.line}>
        <View style={styles.grow}>
          <FieldName
            name={left ? t("note.leftOut", { name: label }) : label}
            focused={focused}
            onPress={value === "" ? undefined : openPart}
          />
          {typing ? (
            <TextInput
              multiline={part !== "passphrase"}
              secureTextEntry={part === "passphrase" && !readable && !shown && value !== ""}
              autoFocus={editing}
              accessibilityLabel={label}
              placeholder={placeholder}
              placeholderTextColor={colors.muted}
              selectionColor={colors.accent}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              textContentType="oneTimeCode"
              autoComplete="off"
              value={value}
              onChangeText={(text) =>
                editBlock(block.id, "sshkey", (old) => ({ ...old, [part]: text }))
              }
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false);
                setEditing(false);
              }}
              style={[local.value, value !== "" && local.keyText, { color: colors.text }]}
            />
          ) : (
            <Pressable
              onPress={() => (block.made ? openPart() : setEditing(true))}
              accessibilityRole="button"
              accessibilityLabel={secret && !shown ? t("note.hidden", { name: label }) : undefined}
            >
              <Text
                numberOfLines={shown ? undefined : 1}
                style={[local.keyValue, { color: colors.text }]}
              >
                {secret && !shown ? DOTS : value.trim()}
              </Text>
            </Pressable>
          )}
        </View>
        {secret && value !== "" && <EyeButton shown={shown} onPress={() => setShown(!shown)} />}
      </View>
    </Well>
  );
}

const local = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", paddingRight: 6, gap: 6 },
  text: {
    minHeight: 72,
    fontSize: 17,
    lineHeight: 24,
    padding: 12,
    textAlignVertical: "top",
  },
  preview: { minHeight: 72, padding: 12 },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  addField: {
    minHeight: 40,
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 7,
  },
  strong: { fontWeight: "600" },
  shrink: { flexShrink: 1 },
  name: { minHeight: 24, paddingTop: 6, flexDirection: "row", alignItems: "center", gap: 4 },
  ownWidth: { alignSelf: "flex-start" },
  value: { fontSize: 17, minHeight: 34, paddingHorizontal: 0, paddingTop: 2, paddingBottom: 8 },
  generate: {
    minHeight: 36,
    borderRadius: 18,
    marginHorizontal: 6,
    paddingHorizontal: 13,
    justifyContent: "center",
  },
  source: { minHeight: 87, textAlignVertical: "top" },
  allLines: { minHeight: 40, alignItems: "center", justifyContent: "center" },
  language: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 },
  own: { paddingHorizontal: 4, paddingTop: 4 },
  keyText: { fontFamily: MONO, fontSize: 13 },
  keyValue: {
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 20,
    minHeight: 34,
    paddingTop: 5,
    paddingBottom: 8,
  },
});
