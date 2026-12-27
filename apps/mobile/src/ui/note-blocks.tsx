/** A received note, block by block. Its content is only ever shown as text. */
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import type { NoteBlockType, PasswordEntry, ReadBlock } from "@skysend/note-format";
import { languageLabel } from "@web/code-languages";
import { copySecret, copyText } from "@/lib/clipboard";
import { markdownBlocks } from "@/lib/notes";
import { Card, Icon, IconButton, icons, Txt } from "./index";
import { CodeText, Markdown } from "./markdown";
import { iconOf } from "./note-types";
import { MONO, useColors } from "./theme";

function CopyButton({ text, what, secret }: { text: string; what: string; secret?: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <IconButton
      icon={copied ? icons.check : icons.copy}
      label={copied ? t("common.copied") : t("note.copy", { what })}
      onPress={() => void (secret ? copySecret : copyText)(text).then(() => setCopied(true))}
    />
  );
}

function Block({
  type,
  title,
  detail,
  copy,
  children,
}: {
  type: NoteBlockType;
  title: string;
  detail?: string;
  copy?: string;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <Card>
      <View style={local.header}>
        <View style={[local.badge, { backgroundColor: colors.soft }]}>
          <Icon name={iconOf(type)} size={17} color={colors.accentText} />
        </View>
        <Txt kind="headline" lines={2} style={local.grow}>
          {title}
        </Txt>
        {detail && (
          <Txt kind="small" color="muted">
            {detail}
          </Txt>
        )}
        {copy !== undefined && <CopyButton text={copy} what={title} />}
      </View>
      <View style={local.body}>{children}</View>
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
            {markdown[i] ? (
              <Markdown text={block.text} />
            ) : (
              <Text selectable style={[local.text, { color: colors.text }]}>
                {block.text}
              </Text>
            )}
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
            {block.entries.map((entry, n) => (
              <Entry key={n} entry={entry} number={n + 1} />
            ))}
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
            <CodeText code={block.code} />
          </Block>
        );
      }
      case "sshkey":
        return (
          <Block key={i} type="sshkey" title={block.label || t("note.types.sshkey")}>
            {block.publicKey !== "" && (
              <KeyPart label={t("note.publicKey")} value={block.publicKey} />
            )}
            {block.privateKey !== "" && (
              <KeyPart label={t("note.privateKey")} value={block.privateKey} secret />
            )}
            {block.passphrase !== "" && (
              <Entry entry={{ label: t("note.passphrase"), value: block.passphrase }} number={1} />
            )}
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

/** A password behind dots, or a value like a user name in clear. */
function Entry({ entry, number }: { entry: PasswordEntry; number: number }) {
  const { t } = useTranslation();
  const colors = useColors();
  const secret = entry.secret !== false;
  const [shown, setShown] = useState(false);
  const name = entry.label || t(secret ? "note.passwordNumber" : "note.fieldNumber", { number });
  return (
    <View>
      <Txt kind="small" color="muted">
        {name}
      </Txt>
      <View style={local.line}>
        <Text
          selectable={!secret || shown}
          accessibilityLabel={secret && !shown ? t("note.hidden", { name }) : undefined}
          style={[local.value, { color: colors.text }]}
        >
          {secret && !shown ? "••••••••••" : entry.value}
        </Text>
        {secret && (
          <IconButton
            icon={shown ? icons.eyeOff : icons.eye}
            label={t(shown ? "common.hidePassword" : "common.showPassword")}
            onPress={() => setShown(!shown)}
          />
        )}
        <CopyButton text={entry.value} what={name} secret={secret} />
      </View>
    </View>
  );
}

function KeyPart({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  return (
    <View>
      <View style={local.line}>
        <Txt kind="small" color="muted" style={local.grow}>
          {label}
        </Txt>
        <CopyButton text={value} what={label} secret={secret} />
      </View>
      <CodeText code={value} />
    </View>
  );
}

const local = StyleSheet.create({
  header: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 12,
    paddingRight: 6,
  },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  body: { paddingHorizontal: 14, paddingBottom: 14, gap: 12 },
  grow: { flex: 1 },
  text: { fontSize: 17, lineHeight: 24 },
  line: { flexDirection: "row", alignItems: "center" },
  value: { flex: 1, fontFamily: MONO, fontSize: 16, lineHeight: 22 },
  unsupported: { padding: 16 },
});
