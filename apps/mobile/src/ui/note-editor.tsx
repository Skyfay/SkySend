/** The note builder: blocks of any type in any order, each in its own card. */
import { MenuView } from "@expo/ui/community/menu";
import { SegmentedControl } from "@expo/ui/community/segmented-control";
import { Slider } from "@expo/ui/community/slider";
import * as Clipboard from "expo-clipboard";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import {
  MAX_BLOCKS,
  MAX_LABEL_LENGTH,
  MAX_PASSWORD_ENTRIES,
  type CodeBlock,
  type NoteBlock,
  type NoteBlockType,
  type PasswordBlock,
  type PasswordEntry,
  type SshKeyBlock,
  type TextBlock,
} from "@skysend/note-format";
import { CODE_LANGUAGES } from "@web/code-languages";
import type { DraftBlock } from "@web/note-editor";
import { calculateEntropy, generatePassword } from "@web/password-generator";
import { generateEd25519KeyPair, generateRSAKeyPair, type SSHKeyPair } from "@web/ssh-keygen";
import { addDraft, moveDraft } from "@/lib/notes";
import { problemText } from "@/lib/problems";
import {
  Button,
  Card,
  Field,
  Hint,
  Icon,
  IconButton,
  icons,
  PasswordField,
  SectionTitle,
  styles,
  tap,
  Txt,
  type IconName,
} from "./index";
import { Markdown } from "./markdown";
import { ChoiceRow } from "./share-options";
import { isIOS, MONO, useColors } from "./theme";

const TYPES = [
  { type: "text", icon: icons.note },
  { type: "password", icon: icons.key },
  { type: "code", icon: icons.code },
  { type: "sshkey", icon: icons.terminal },
] as const satisfies ReadonlyArray<{ type: NoteBlockType; icon: IconName }>;

export const iconOf = (type: NoteBlockType) => TYPES.find((known) => known.type === type)!.icon;

/** Changes a block as it is then, since a key may be done long after it was asked for. */
type Edit<T extends NoteBlock> = (change: (block: T) => T) => void;
type BlockProps<T extends NoteBlock> = { block: T; edit: Edit<T>; menu: ReactNode };
type Update = (change: (drafts: DraftBlock[]) => DraftBlock[]) => void;

export function NoteEditor({ drafts, onChange }: { drafts: DraftBlock[]; onChange: Update }) {
  const { t } = useTranslation();
  const colors = useColors();
  const add = (type: NoteBlockType) => {
    tap();
    onChange((current) => addDraft(current, type));
  };

  if (drafts.length === 0) {
    return (
      <>
        <View style={local.grid}>
          {TYPES.map(({ type, icon }) => (
            <Pressable
              key={type}
              onPress={() => add(type)}
              accessibilityRole="button"
              style={({ pressed }) => [
                local.start,
                { backgroundColor: colors.card },
                pressed && styles.pressed,
              ]}
            >
              <View style={[styles.badge, { backgroundColor: colors.soft }]}>
                <Icon name={icon} size={21} color={colors.accentText} />
              </View>
              <View>
                <Txt kind="headline">{t(`note.types.${type}`)}</Txt>
                <Txt kind="small" color="muted">
                  {t(`note.about.${type}`)}
                </Txt>
              </View>
            </Pressable>
          ))}
        </View>
        <Hint>{t("note.startHint")}</Hint>
      </>
    );
  }

  return (
    <>
      {drafts.map((draft, index) => (
        <BlockEditor
          key={draft.id}
          draft={draft}
          onChange={onChange}
          first={index === 0}
          last={index === drafts.length - 1}
        />
      ))}
      {drafts.length < MAX_BLOCKS && (
        <>
          <SectionTitle>{t("note.add")}</SectionTitle>
          <View style={local.chips}>
            {TYPES.map(({ type, icon }) => (
              <Chip
                key={type}
                icon={icon}
                label={t(`note.types.${type}`)}
                onPress={() => add(type)}
              />
            ))}
          </View>
        </>
      )}
    </>
  );
}

function BlockEditor({
  draft,
  onChange,
  first,
  last,
}: {
  draft: DraftBlock;
  onChange: Update;
  first: boolean;
  last: boolean;
}) {
  const { t } = useTranslation();
  const { id } = draft;
  /** The type of a block never changes, so a change for its type fits the block with its id. */
  const edit =
    <T extends NoteBlock>(): Edit<T> =>
    (change) =>
      onChange((current) =>
        current.map((known) =>
          known.id === id
            ? ({ ...change(known as unknown as T), id } as unknown as DraftBlock)
            : known,
        ),
      );
  const menu = (
    <MoreMenu
      label={t("note.blockMenu", { type: t(`note.types.${draft.type}`) })}
      actions={[
        { id: "up", title: t("note.moveUp"), disabled: first },
        { id: "down", title: t("note.moveDown"), disabled: last },
        { id: "remove", title: t("note.removeBlock"), destructive: true },
      ]}
      onAction={(action) =>
        onChange((current) =>
          action === "remove"
            ? current.filter((known) => known.id !== id)
            : moveDraft(current, id, action === "up" ? -1 : 1),
        )
      }
    />
  );
  switch (draft.type) {
    case "text":
      return <TextEditor block={draft} edit={edit()} menu={menu} />;
    case "password":
      return <PasswordEditor block={draft} edit={edit()} menu={menu} />;
    case "code":
      return <CodeEditor block={draft} edit={edit()} menu={menu} />;
    case "sshkey":
      return <SshKeyEditor block={draft} edit={edit()} menu={menu} />;
  }
}

/** The menu of the system behind three dots. */
function MoreMenu<T extends string>({
  label,
  actions,
  onAction,
}: {
  label: string;
  actions: Array<{ id: T; title: string; disabled?: boolean; destructive?: boolean }>;
  onAction: (id: T) => void;
}) {
  const colors = useColors();
  return (
    <MenuView
      actions={actions.map(({ id, title, disabled, destructive }) => ({
        id,
        title,
        attributes: { disabled, destructive },
        ...(destructive ? { titleColor: colors.danger } : {}),
      }))}
      onPressAction={({ nativeEvent }) => {
        const action = actions.find(({ id }) => id === nativeEvent.event);
        if (action) onAction(action.id);
      }}
    >
      <View style={styles.iconButton} accessibilityRole="button" accessibilityLabel={label}>
        <Icon name={icons.more} size={20} color={colors.muted} />
      </View>
    </MenuView>
  );
}

/** The card of a block: its type, an optional title, its menu and its content. */
function Frame({
  type,
  title,
  onTitle,
  placeholder,
  maxLength,
  menu,
  children,
}: {
  type: NoteBlockType;
  title: string;
  onTitle: (title: string) => void;
  placeholder?: string;
  maxLength?: number;
  menu: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Card>
      <View style={local.header}>
        <View style={[local.badge, { backgroundColor: colors.soft }]}>
          <Icon name={iconOf(type)} size={17} color={colors.accentText} />
        </View>
        <TextInput
          accessibilityLabel={placeholder ?? t("note.blockTitle")}
          placeholder={placeholder ?? `${t(`note.types.${type}`)}, ${t("note.blockTitle")}`}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          value={title}
          onChangeText={onTitle}
          maxLength={maxLength}
          style={[local.title, { color: colors.text }]}
        />
        {menu}
      </View>
      <View style={local.body}>{children}</View>
    </Card>
  );
}

/** Several lines of input on a tinted field. */
function Area({ mono, style, ...props }: TextInputProps & { mono?: boolean }) {
  const colors = useColors();
  return (
    <TextInput
      multiline
      placeholderTextColor={colors.muted}
      selectionColor={colors.accent}
      {...(mono ? { autoCapitalize: "none", autoCorrect: false, spellCheck: false } : {})}
      {...props}
      style={[
        local.area,
        mono && local.mono,
        { color: colors.text, backgroundColor: colors.page },
        style,
      ]}
    />
  );
}

function Segments({
  values,
  index,
  onIndex,
}: {
  values: string[];
  index: number;
  onIndex: (index: number) => void;
}) {
  const colors = useColors();
  return (
    <SegmentedControl
      values={values}
      selectedIndex={index}
      tintColor={isIOS ? undefined : colors.soft}
      onChange={({ nativeEvent }) => {
        tap();
        onIndex(nativeEvent.selectedSegmentIndex);
      }}
    />
  );
}

function Chip({
  label,
  icon,
  on,
  onPress,
}: {
  label: string;
  icon?: IconName;
  /** Undefined for a chip that is a button and no switch. */
  on?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={on === undefined ? "button" : "checkbox"}
      accessibilityState={on === undefined ? undefined : { checked: on }}
      style={({ pressed }) => [
        local.chip,
        { backgroundColor: on === undefined ? colors.card : on ? colors.soft : colors.page },
        pressed && styles.pressed,
      ]}
    >
      {icon && <Icon name={icon} size={16} color={colors.accentText} />}
      <Txt kind="label" color={on ? "accentText" : "text"}>
        {label}
      </Txt>
    </Pressable>
  );
}

const TEXT_MODES = ["plain", "markdown", "preview"] as const;

function TextEditor({ block, edit, menu }: BlockProps<TextBlock>) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState(false);
  const mode = preview ? "preview" : block.format;
  return (
    <Frame
      type="text"
      title={block.label ?? ""}
      onTitle={(label) => edit((old) => ({ ...old, label }))}
      maxLength={MAX_LABEL_LENGTH}
      menu={menu}
    >
      <Segments
        values={TEXT_MODES.map((value) => t(`note.${value}`))}
        index={TEXT_MODES.indexOf(mode)}
        onIndex={(index) => {
          const next = TEXT_MODES[index] ?? "plain";
          setPreview(next === "preview");
          // The preview shows Markdown, so looking at it chooses the format too.
          edit((old) => ({ ...old, format: next === "plain" ? "plain" : "markdown" }));
        }}
      />
      {preview ? (
        <View style={local.preview}>
          {block.text ? (
            <Markdown text={block.text} />
          ) : (
            <Txt color="muted">{t("note.previewEmpty")}</Txt>
          )}
        </View>
      ) : (
        <Area
          accessibilityLabel={t("note.types.text")}
          placeholder={t("send.notePlaceholder")}
          value={block.text}
          onChangeText={(text) => edit((old) => ({ ...old, text }))}
        />
      )}
    </Frame>
  );
}

function PasswordEditor({ block, edit, menu }: BlockProps<PasswordBlock>) {
  const { t } = useTranslation();
  const colors = useColors();
  const [generator, setGenerator] = useState<number | null>(null);
  const change = (index: number, entry: Partial<PasswordEntry>) =>
    edit((old) => ({
      ...old,
      entries: old.entries.map((known, i) => (i === index ? { ...known, ...entry } : known)),
    }));

  return (
    <Frame
      type="password"
      title={block.label ?? ""}
      onTitle={(label) => edit((old) => ({ ...old, label }))}
      maxLength={MAX_LABEL_LENGTH}
      menu={menu}
    >
      {block.entries.map((entry, index) => {
        const number = index + 1;
        const secret = entry.secret !== false;
        const name =
          entry.label || t(secret ? "note.passwordNumber" : "note.fieldNumber", { number });
        return (
          <View key={index} style={[local.entry, { borderColor: colors.line }]}>
            <View style={local.line}>
              <TextInput
                accessibilityLabel={t("note.entryLabel", { number })}
                placeholder={t("note.entryLabel", { number })}
                placeholderTextColor={colors.muted}
                selectionColor={colors.accent}
                value={entry.label}
                onChangeText={(label) => change(index, { label })}
                style={[local.entryLabel, { color: colors.text }]}
              />
              <MoreMenu
                label={t("note.entryMenu", { name })}
                actions={[
                  { id: "copy", title: t("link.copy"), disabled: !entry.value },
                  { id: "secret", title: t(secret ? "note.makePlain" : "note.makeSecret") },
                  {
                    id: "remove",
                    title: t("note.removeEntry"),
                    destructive: true,
                    disabled: block.entries.length === 1,
                  },
                ]}
                onAction={(action) => {
                  if (action === "copy") void Clipboard.setStringAsync(entry.value);
                  else if (action === "secret") {
                    setGenerator(null);
                    change(index, { secret: secret ? false : undefined });
                  } else {
                    setGenerator(null);
                    edit((old) => ({ ...old, entries: old.entries.filter((_, i) => i !== index) }));
                  }
                }}
              />
            </View>
            {secret ? (
              <View style={local.line}>
                <View style={styles.grow}>
                  <PasswordField
                    accessibilityLabel={name}
                    placeholder={t("common.password")}
                    value={entry.value}
                    onChangeText={(value) => change(index, { value })}
                  />
                </View>
                <IconButton
                  icon={icons.wand}
                  label={t("note.generator")}
                  onPress={() => setGenerator(generator === index ? null : index)}
                />
              </View>
            ) : (
              <Field
                label={name}
                placeholder={t("note.value")}
                value={entry.value}
                onChangeText={(value) => change(index, { value })}
              />
            )}
            {generator === index && (
              <Generator
                onPassword={(value) => {
                  change(index, { value });
                  setGenerator(null);
                }}
              />
            )}
          </View>
        );
      })}
      {block.entries.length < MAX_PASSWORD_ENTRIES && (
        <Pressable
          onPress={() =>
            edit((old) => ({ ...old, entries: [...old.entries, { label: "", value: "" }] }))
          }
          accessibilityRole="button"
          style={({ pressed }) => [local.addEntry, pressed && styles.pressed]}
        >
          <Icon name={icons.plus} size={17} color={colors.accentText} />
          <Txt color="accentText">{t("note.addEntry")}</Txt>
        </Pressable>
      )}
    </Frame>
  );
}

const SETS = [
  { key: "uppercase", label: "A-Z" },
  { key: "lowercase", label: "a-z" },
  { key: "numbers", label: "0-9" },
  { key: "symbols", label: "!@#$" },
] as const;

function Generator({ onPassword }: { onPassword: (password: string) => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  const [options, setOptions] = useState({
    length: 20,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
  });
  const entropy = calculateEntropy(options);
  return (
    <View style={local.generator}>
      <Txt kind="label">
        {t("note.length", { count: options.length })}
        {entropy > 0 ? `, ${t("note.entropy", { bits: entropy })}` : ""}
      </Txt>
      <Slider
        value={options.length}
        minimumValue={8}
        maximumValue={64}
        minimumTrackTintColor={colors.accent}
        maximumTrackTintColor={colors.fill}
        thumbTintColor={colors.accent}
        onValueChange={(length) => setOptions((old) => ({ ...old, length: Math.round(length) }))}
        style={local.slider}
      />
      <View style={local.chips}>
        {SETS.map(({ key, label }) => (
          <Chip
            key={key}
            label={label}
            on={options[key]}
            onPress={() => setOptions((old) => ({ ...old, [key]: !old[key] }))}
          />
        ))}
      </View>
      <Button
        kind="plain"
        title={t("note.generate")}
        icon={icons.wand}
        disabled={entropy === 0}
        onPress={() => onPassword(generatePassword(options))}
      />
    </View>
  );
}

function CodeEditor({ block, edit, menu }: BlockProps<CodeBlock>) {
  const { t } = useTranslation();
  return (
    <Frame
      type="code"
      title={block.title}
      onTitle={(title) => edit((old) => ({ ...old, title }))}
      placeholder={t("note.fileName")}
      menu={menu}
    >
      <View style={local.edge}>
        <ChoiceRow
          label={t("note.language")}
          value={block.language}
          choices={CODE_LANGUAGES.map(({ value, label }) => ({
            value: value as string,
            label: value === "auto" ? t("note.languageAuto") : label,
          }))}
          onChange={(language) => edit((old) => ({ ...old, language }))}
        />
      </View>
      <Area
        mono
        accessibilityLabel={t("note.types.code")}
        placeholder={t("note.codePlaceholder")}
        value={block.code}
        onChangeText={(code) => edit((old) => ({ ...old, code }))}
      />
    </Frame>
  );
}

const PARTS = ["publicKey", "privateKey", "passphrase"] as const;
type Part = (typeof PARTS)[number];
const NO_KEY = { publicKey: "", privateKey: "", passphrase: "" };

function SshKeyEditor({ block, edit, menu }: BlockProps<SshKeyBlock>) {
  const { t } = useTranslation();
  const [paste, setPaste] = useState(false);
  const [algorithm, setAlgorithm] = useState<"ed25519" | "rsa">("ed25519");
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [pair, setPair] = useState<SSHKeyPair | null>(null);
  const [parts, setParts] = useState<readonly Part[]>(PARTS);
  const [busy, setBusy] = useState(false);

  /** Puts only the chosen parts of a generated key into the note. */
  const include = (made: SSHKeyPair, chosen: readonly Part[]) => {
    const all = { publicKey: made.publicKey, privateKey: made.privateKey, passphrase };
    edit((old) => ({
      ...old,
      ...NO_KEY,
      ...Object.fromEntries(chosen.map((part) => [part, all[part]])),
    }));
  };
  const clear = () => {
    setPair(null);
    edit((old) => ({ ...old, ...NO_KEY }));
  };
  const generate = async () => {
    setBusy(true);
    try {
      const made =
        algorithm === "ed25519"
          ? await generateEd25519KeyPair(comment, passphrase || undefined)
          : await generateRSAKeyPair(4096, comment, passphrase || undefined);
      // Never quietly without the passphrase that was asked for.
      if (made.extrasDropped) throw new Error("The key could not take the comment and passphrase");
      setPair(made);
      include(made, parts);
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame
      type="sshkey"
      title={block.label ?? ""}
      onTitle={(label) => edit((old) => ({ ...old, label }))}
      maxLength={MAX_LABEL_LENGTH}
      menu={menu}
    >
      {!busy && (
        <Segments
          values={[t("note.keyGenerate"), t("note.keyPaste")]}
          index={paste ? 1 : 0}
          onIndex={(index) => {
            setPaste(index === 1);
            clear();
          }}
        />
      )}
      {paste ? (
        (["publicKey", "privateKey"] as const).map((part) => (
          <View key={part} style={local.part}>
            <Txt kind="label" color="muted">
              {t(`note.${part}`)}
            </Txt>
            <Area
              mono
              accessibilityLabel={t(`note.${part}`)}
              placeholder={part === "publicKey" ? "ssh-ed25519 AAAA…" : "-----BEGIN …"}
              value={block[part]}
              onChangeText={(value) => edit((old) => ({ ...old, [part]: value }))}
              style={local.short}
            />
          </View>
        ))
      ) : pair ? (
        <>
          <View style={local.part}>
            <Txt kind="headline">{pair.algorithm === "rsa" ? "RSA 4096" : "Ed25519"}</Txt>
            <Txt kind="small" color="muted" style={local.monoFont}>
              {pair.fingerprint}
            </Txt>
          </View>
          <Txt kind="label" color="muted">
            {t("note.keyParts")}
          </Txt>
          <View style={local.chips}>
            {PARTS.filter((part) => part !== "passphrase" || passphrase).map((part) => (
              <Chip
                key={part}
                label={t(`note.${part}`)}
                on={parts.includes(part)}
                onPress={() => {
                  const next = PARTS.filter((known) =>
                    known === part ? !parts.includes(part) : parts.includes(known),
                  );
                  setParts(next);
                  include(pair, next);
                }}
              />
            ))}
          </View>
          <Button kind="plain" title={t("note.keyAgain")} icon={icons.refresh} onPress={clear} />
        </>
      ) : (
        <>
          <View style={local.chips}>
            <Chip
              label="Ed25519"
              on={algorithm === "ed25519"}
              onPress={() => setAlgorithm("ed25519")}
            />
            <Chip label="RSA 4096" on={algorithm === "rsa"} onPress={() => setAlgorithm("rsa")} />
          </View>
          <Field
            label={t("note.comment")}
            placeholder={t("note.comment")}
            value={comment}
            onChangeText={setComment}
          />
          <PasswordField
            accessibilityLabel={t("note.passphrase")}
            placeholder={t("note.passphraseOptional")}
            value={passphrase}
            onChangeText={setPassphrase}
          />
          <Button
            kind="plain"
            title={t("note.keyMake")}
            icon={icons.key}
            busy={busy}
            onPress={() => void generate()}
          />
        </>
      )}
    </Frame>
  );
}

const local = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  start: {
    flexGrow: 1,
    flexBasis: "45%",
    minHeight: 136,
    borderRadius: 22,
    borderCurve: "continuous",
    padding: 14,
    gap: 12,
    justifyContent: "space-between",
  },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12, paddingTop: 6 },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { flex: 1, minHeight: 44, fontSize: 17, fontWeight: "600", padding: 0 },
  body: { padding: 12, paddingTop: 6, gap: 12 },
  area: {
    minHeight: 140,
    borderRadius: 16,
    borderCurve: "continuous",
    padding: 14,
    fontSize: 17,
    lineHeight: 24,
    textAlignVertical: "top",
  },
  mono: { fontFamily: MONO, fontSize: 14, lineHeight: 20 },
  monoFont: { fontFamily: MONO },
  short: { minHeight: 84 },
  preview: { minHeight: 140, paddingHorizontal: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  entry: { gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 12 },
  line: { flexDirection: "row", alignItems: "center" },
  entryLabel: { flex: 1, minHeight: 44, fontSize: 15, paddingHorizontal: 4, paddingVertical: 0 },
  addEntry: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 4 },
  generator: { gap: 10, paddingTop: 10 },
  slider: { height: 40, width: "100%" },
  // The menu row brings its own padding and the width of a card.
  edge: { marginHorizontal: -12 },
  part: { gap: 6 },
});
