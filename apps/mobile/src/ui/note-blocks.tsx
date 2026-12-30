/** A received note, block by block. Its content is only ever shown as text. */
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import type { NoteBlockType, PasswordEntry, ReadBlock } from "@skysend/note-format";
import { languageLabel } from "@web/code-languages";
import { copySecret, copyText } from "@/lib/clipboard";
import { markdownBlocks, startOfCode } from "@/lib/notes";
import { Card, IconButton, icons, styles, Txt } from "./index";
import { CodeText, Markdown } from "./markdown";
import { algorithmOf, AllLines } from "./note-cards";
import { cardStyles, DOTS, KindSign, Well } from "./note-parts";
import { useColors } from "./theme";

/** Copies something and says so for a moment. */
export function useCopy(text: string, secret = false) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => void (secret ? copySecret : copyText)(text).then(() => setCopied(true));
  return { copied, copy };
}

function CopyButton({ text, what, secret }: { text: string; what: string; secret?: boolean }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy(text, secret);
  return (
    <IconButton
      icon={copied ? icons.check : icons.copy}
      label={copied ? t("common.copied") : t("note.copy", { what })}
      onPress={copy}
    />
  );
}

/** The format knows no templates, so a block has the sign of its kind and the title it came with. */
function Block({
  type,
  title,
  detail,
  copy,
  children,
}: {
  type: NoteBlockType;
  title: string;
  detail?: string | null;
  copy?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <View style={local.header}>
        <View style={cardStyles.head}>
          <KindSign choice={type} />
          <Txt kind="headline" lines={2} heading style={styles.grow}>
            {title}
          </Txt>
        </View>
        {detail && (
          <Txt kind="label" color="muted" lines={1} style={copy === undefined && local.detail}>
            {detail}
          </Txt>
        )}
        {copy !== undefined && <CopyButton text={copy} what={title} />}
      </View>
      {children}
    </Card>
  );
}

export function NoteBlocks({ blocks }: { blocks: readonly ReadBlock[] }) {
  const { t } = useTranslation();
  const colors = useColors();
  const markdown = markdownBlocks(blocks);
  return blocks.map((block, i) => {
    switch (block.type) {
      case "text":
        return (
          <Block
            key={i}
            type="text"
            title={
              block.label || t(block.format === "markdown" ? "note.markdown" : "note.types.text")
            }
            copy={block.text}
          >
            <View style={local.text}>
              {markdown[i] ? (
                <Markdown text={block.text} />
              ) : (
                <Text selectable style={[cardStyles.text, { color: colors.text }]}>
                  {block.text}
                </Text>
              )}
            </View>
          </Block>
        );
      case "password":
        // A note of an old version can hold an empty list.
        if (block.entries.length === 0) return null;
        return (
          <Block
            key={i}
            type="password"
            title={
              block.label ||
              t(
                block.entries.some((entry) => entry.secret === false)
                  ? "note.fields"
                  : "note.types.password",
              )
            }
          >
            <View style={cardStyles.wells}>
              {block.entries.map((entry, n) => (
                <Entry key={n} entry={entry} number={n + 1} />
              ))}
            </View>
          </Block>
        );
      case "code": {
        // Code without a name is numbered among the code only.
        const number = blocks.slice(0, i + 1).filter((known) => known.type === "code").length;
        return (
          <Block
            key={i}
            type="code"
            title={block.title || t("note.codeNumber", { number })}
            detail={block.language === "auto" ? undefined : languageLabel(block.language)}
            copy={block.code}
          >
            <Code code={block.code} />
          </Block>
        );
      }
      case "sshkey":
        return (
          <Block
            key={i}
            type="sshkey"
            title={block.label || t("note.types.sshkey")}
            detail={algorithmOf(block.publicKey)}
          >
            <View style={cardStyles.wells}>
              {block.publicKey !== "" && (
                <Entry
                  entry={{ label: t("note.publicKey"), value: block.publicKey, secret: false }}
                  number={1}
                />
              )}
              {block.privateKey !== "" && (
                <Entry
                  entry={{ label: t("note.privateKey"), value: block.privateKey }}
                  number={1}
                />
              )}
              {block.passphrase !== "" && (
                <Entry
                  entry={{ label: t("note.passphrase"), value: block.passphrase }}
                  number={1}
                />
              )}
            </View>
          </Block>
        );
      case "unsupported":
        return (
          <Card key={i} style={local.unsupported}>
            <Txt color="muted">{t("note.unsupported")}</Txt>
          </Card>
        );
    }
  });
}

/** A code, folded when it is long. */
function Code({ code }: { code: string }) {
  const [open, setOpen] = useState(false);
  const long = open ? null : startOfCode(code);
  return (
    <View style={cardStyles.wells}>
      <Well>
        <CodeText bare code={long ? long.start : code} />
      </Well>
      {long && <AllLines lines={long.lines} onPress={() => setOpen(true)} />}
    </View>
  );
}

/** A password behind dots, or a value like a user name in clear. */
function Entry({ entry, number }: { entry: PasswordEntry; number: number }) {
  const { t } = useTranslation();
  const colors = useColors();
  const secret = entry.secret !== false;
  const [shown, setShown] = useState(false);
  const name = entry.label || t(secret ? "note.passwordNumber" : "note.fieldNumber", { number });
  return (
    <Well>
      <View style={cardStyles.line}>
        <View style={local.entry}>
          <Txt kind="small" color="muted">
            {name}
          </Txt>
          <Text
            selectable={!secret || shown}
            accessibilityLabel={secret && !shown ? t("note.hidden", { name }) : undefined}
            style={[secret ? cardStyles.mono : cardStyles.text, { color: colors.text }]}
          >
            {secret && !shown ? DOTS : entry.value}
          </Text>
        </View>
        {secret && (
          <IconButton
            icon={shown ? icons.eyeOff : icons.eye}
            label={t(shown ? "common.hidePassword" : "common.showPassword")}
            onPress={() => setShown(!shown)}
          />
        )}
        <CopyButton text={entry.value} what={name} secret={secret} />
      </View>
    </Well>
  );
}

const local = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingRight: 6, gap: 6 },
  detail: { paddingRight: 10 },
  text: { paddingHorizontal: 16, paddingBottom: 16 },
  entry: { flex: 1, paddingTop: 6, paddingBottom: 8, gap: 2 },
  unsupported: { padding: 16 },
});
