/**
 * Markdown of a note, which anyone with a link can write. It becomes text and views of this app
 * only: no HTML, no images, and a link opens nothing but a web page or a mail.
 */
import type { PhrasingContent, RootContent, TableRow } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { useMemo, type ReactNode } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { safeUrl, tablesThatFit } from "@/lib/notes";
import { MONO, useColors, type Colors } from "./theme";

/** A crafted note nests thousands of quotes. Below this depth nothing is shown. */
const MAX_DEPTH = 16;

export function Markdown({ text }: { text: string }) {
  const colors = useColors();
  const tree = useMemo(
    () => fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }),
    [text],
  );
  const page = useMemo(() => ({ colors, text, tables: tablesThatFit(tree) }), [colors, text, tree]);
  return <View style={local.blocks}>{blocksOf(tree.children, page, 0)}</View>;
}

function inline(nodes: readonly PhrasingContent[], colors: Colors, depth: number): ReactNode {
  if (depth > MAX_DEPTH) return "…";
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
      case "html":
        return node.value;
      case "strong":
        return (
          <Text key={i} style={local.strong}>
            {inline(node.children, colors, depth + 1)}
          </Text>
        );
      case "emphasis":
        return (
          <Text key={i} style={local.emphasis}>
            {inline(node.children, colors, depth + 1)}
          </Text>
        );
      case "delete":
        return (
          <Text key={i} style={local.delete}>
            {inline(node.children, colors, depth + 1)}
          </Text>
        );
      case "inlineCode":
        return (
          <Text key={i} style={[local.inlineCode, { backgroundColor: colors.control }]}>
            {node.value}
          </Text>
        );
      case "link": {
        const url = safeUrl(node.url);
        return (
          <Text
            key={i}
            {...(url
              ? {
                  accessibilityRole: "link" as const,
                  onPress: () => void Linking.openURL(url).catch(() => {}),
                  style: { color: colors.accentText, textDecorationLine: "underline" as const },
                }
              : {})}
          >
            {inline(node.children, colors, depth + 1)}
          </Text>
        );
      }
      case "linkReference":
        return <Text key={i}>{inline(node.children, colors, depth + 1)}</Text>;
      case "image":
      case "imageReference":
        return node.alt ?? "";
      case "break":
        return "\n";
      case "footnoteReference":
        return `[${node.label ?? node.identifier}]`;
    }
  });
}

/** What every block of one text shares. */
interface Shared {
  colors: Colors;
  /** The text as it was written. */
  text: string;
  tables: ReadonlySet<RootContent>;
}

function blocksOf(nodes: readonly RootContent[], shared: Shared, depth: number): ReactNode {
  const { colors } = shared;
  if (depth > MAX_DEPTH) return <Text style={{ color: colors.muted }}>…</Text>;
  const text = [local.text, { color: colors.text }];
  return nodes.map((node, i) => {
    switch (node.type) {
      case "paragraph":
        return (
          <Text key={i} selectable style={text}>
            {inline(node.children, colors, depth)}
          </Text>
        );
      case "heading":
        return (
          <Text
            key={i}
            selectable
            accessibilityRole="header"
            style={[...text, headings[node.depth - 1]]}
          >
            {inline(node.children, colors, depth)}
          </Text>
        );
      case "html":
        return (
          <Text key={i} selectable style={text}>
            {node.value}
          </Text>
        );
      case "code":
        return <CodeText key={i} code={node.value} />;
      case "blockquote":
        return (
          <View key={i} style={[local.quote, { borderColor: colors.accent }]}>
            {blocksOf(node.children, shared, depth + 1)}
          </View>
        );
      case "list":
        return (
          <View key={i} style={local.list}>
            {node.children.map((item, n) => (
              <View key={n} style={local.item}>
                <Text style={[...text, local.marker]}>
                  {typeof item.checked === "boolean"
                    ? item.checked
                      ? "☑"
                      : "☐"
                    : node.ordered
                      ? `${(node.start ?? 1) + n}.`
                      : "•"}
                </Text>
                <View style={local.itemBody}>{blocksOf(item.children, shared, depth + 1)}</View>
              </View>
            ))}
          </View>
        );
      case "thematicBreak":
        return <View key={i} style={[local.rule, { backgroundColor: colors.line }]} />;
      case "table":
        return shared.tables.has(node) ? (
          <Table key={i} rows={node.children} />
        ) : (
          <CodeText
            key={i}
            code={shared.text.slice(node.position?.start.offset, node.position?.end.offset)}
          />
        );
      default:
        return null;
    }
  });
}

function Table({ rows }: { rows: readonly TableRow[] }) {
  const colors = useColors();
  return (
    <ScrollView horizontal>
      {/* By column, so the cells of one are as wide as its widest. */}
      {(rows[0]?.children ?? []).map((_, column) => (
        <View key={column}>
          {rows.map((row, n) => (
            <Text
              key={n}
              numberOfLines={1}
              style={[
                local.cell,
                { color: colors.text, borderColor: colors.line },
                n === 0 && local.strong,
              ]}
            >
              {inline(row.children[column]?.children ?? [], colors, 0)}
            </Text>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

/** Code as it is written. Long lines scroll to the side. */
/** `bare` where it lies on a ground already. */
export function CodeText({ code, bare = false }: { code: string; bare?: boolean }) {
  const colors = useColors();
  return (
    <ScrollView horizontal style={!bare && [local.code, { backgroundColor: colors.control }]}>
      <Text selectable style={[local.codeText, { color: colors.text }]}>
        {code}
      </Text>
    </ScrollView>
  );
}

const local = StyleSheet.create({
  blocks: { gap: 12 },
  text: { fontSize: 17, lineHeight: 24 },
  strong: { fontWeight: "700" },
  emphasis: { fontStyle: "italic" },
  delete: { textDecorationLine: "line-through" },
  inlineCode: { fontFamily: MONO, fontSize: 15 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, gap: 8 },
  list: { gap: 6 },
  item: { flexDirection: "row", gap: 8 },
  itemBody: { flex: 1, gap: 6 },
  marker: { minWidth: 18 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  cell: {
    fontSize: 15,
    lineHeight: 20,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  code: { borderRadius: 16, borderCurve: "continuous" },
  codeText: { fontFamily: MONO, fontSize: 14, lineHeight: 20, padding: 14 },
});

const headings = [
  { fontSize: 24, lineHeight: 30, fontWeight: "700" },
  { fontSize: 21, lineHeight: 27, fontWeight: "700" },
  { fontSize: 19, lineHeight: 25, fontWeight: "600" },
  { fontWeight: "600" },
  { fontWeight: "600" },
  { fontWeight: "600" },
] as const;
