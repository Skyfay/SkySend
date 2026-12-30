/** What SkySend is, in three pages. Shown before the first server is chosen, and from the settings. */
import { useRef, useState, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { Button, Icon, icons, styles, Txt } from "./index";
import { above, Glow } from "./page";
import { Pigeon } from "./pigeon";
import { Flags } from "./servers";
import { GUTTER, MONO, useColors } from "./theme";

const PAGES = [
  { title: "intro.startTitle", text: "intro.startText", Art: Start },
  { title: "intro.keyTitle", text: "intro.keyText", Art: Key },
  { title: "intro.manyTitle", text: "intro.manyText", Art: Many },
] as const;

export function Intro({ last, onDone }: { last: string; onDone: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const width = useWindowDimensions().width - insets.left - insets.right;
  const pages = useRef<ComponentRef<typeof ScrollView>>(null);
  const [at, setAt] = useState(0);
  const end = at === PAGES.length - 1;
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.page,
        paddingTop: above(insets),
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <Glow />
      <View style={local.skip}>
        <Pressable
          onPress={onDone}
          accessibilityRole="button"
          style={({ pressed }) => [local.skipButton, pressed && styles.pressed]}
        >
          <Txt color="muted">{t("intro.skip")}</Txt>
        </Pressable>
      </View>
      <ScrollView
        ref={pages}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={32}
        // A window that changes its size, like when a phone unfolds, stays on its page.
        onLayout={() => pages.current?.scrollTo({ x: at * width, animated: false })}
        onScroll={({ nativeEvent }) => {
          const now = Math.round(nativeEvent.contentOffset.x / width);
          if (now !== at && PAGES[now]) setAt(now);
        }}
      >
        {PAGES.map(({ title, text, Art }) => (
          <ScrollView
            key={title}
            style={{ width }}
            contentContainerStyle={local.page}
            showsVerticalScrollIndicator={false}
          >
            <View style={[styles.column, local.words]}>
              <View style={local.art} importantForAccessibility="no-hide-descendants">
                <Art />
              </View>
              <Txt kind="large" heading style={styles.center}>
                {t(title)}
              </Txt>
              <Txt color="muted" style={styles.center}>
                {t(text)}
              </Txt>
            </View>
          </ScrollView>
        ))}
      </ScrollView>
      <View style={[local.foot, { paddingBottom: insets.bottom + 16 }]}>
        <View style={local.dots} importantForAccessibility="no-hide-descendants">
          {PAGES.map(({ title }, i) => (
            <View
              key={title}
              style={[
                local.dot,
                { backgroundColor: i === at ? colors.accent : colors.control },
                i === at && local.current,
              ]}
            />
          ))}
        </View>
        <View style={styles.column}>
          <Button
            title={end ? last : t("common.next")}
            onPress={() =>
              end ? onDone() : pages.current?.scrollTo({ x: (at + 1) * width, animated: true })
            }
          />
        </View>
      </View>
    </View>
  );
}

/** What can be sent, and the pigeon that brings it. */
function Start() {
  const colors = useColors();
  return (
    <View style={local.start}>
      <Photo colors={["#7fb8dc", "#4f87ab", "#1f4f6e"]} style={local.left} />
      <View style={[local.photo, local.right, local.lines, { backgroundColor: colors.card }]}>
        {[64, 100, 88, 104, 52].map((width, i) => (
          <View
            key={width}
            style={[local.text, { width, backgroundColor: i ? colors.control : colors.accent }]}
          />
        ))}
      </View>
      <View style={[local.round, local.front, { backgroundColor: colors.card }]}>
        <Pigeon size={116} />
      </View>
    </View>
  );
}

function Photo({
  colors: [sky, far, near],
  style,
}: {
  colors: [string, string, string];
  style: object;
}) {
  return (
    <View style={[local.photo, style]}>
      <Svg width="100%" height="100%" viewBox="0 0 150 196" preserveAspectRatio="xMidYMid slice">
        <Rect width={150} height={196} fill={sky} />
        <Circle cx={112} cy={46} r={15} fill="#ffffff" fillOpacity={0.85} />
        <Path d="M0 120l38-36 34 30 32-44 46 48v78H0z" fill={far} />
        <Path d="M0 160l46-26 48 22 56-24v64H0z" fill={near} />
      </Svg>
    </View>
  );
}

/** A photo turns into something nobody can read, and the key stays in the link. */
function Key() {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <View style={local.wide}>
      <View style={[local.box, local.line, { backgroundColor: colors.card }]}>
        <Photo colors={["#ef8a80", "#5b4a86", "#2f2750"]} style={local.small} />
        <Icon name={icons.next} size={16} color={colors.muted} />
        <Text style={[local.cipher, { color: colors.muted }]}>
          9f2c a71e 04bd 7c55 e1d8 3b90 6fa2 11c4
        </Text>
      </View>
      <View style={[local.box, { backgroundColor: colors.card }]}>
        <Txt color="muted">
          ch.skysend.app/file/k7Qm
          <Txt color="accentText" style={{ fontWeight: "700" }}>
            #{t("intro.key")}
          </Txt>
        </Txt>
      </View>
      <View style={[local.box, local.line, { backgroundColor: colors.card }]}>
        <Icon name={icons.clock} size={20} color={colors.accentText} />
        <Txt style={styles.grow}>{t("intro.deleted")}</Txt>
        <Txt color="muted">{t("time.days", { count: 7 })}</Txt>
      </View>
    </View>
  );
}

const FLAGS = ["🇩🇪", "🇳🇱", "🇺🇸"].map((flag) => ({ name: flag, url: flag, flag, online: true }));

/** One project, and who runs its servers. */
function Many() {
  const { t } = useTranslation();
  const colors = useColors();
  const servers = [
    { name: t("intro.official"), sign: <Text style={local.flag}>🇨🇭</Text> },
    { name: t("intro.community"), sign: <Flags list={FLAGS} size={34} /> },
    { name: t("intro.own"), sign: <Icon name={icons.home} size={28} color={colors.accentText} /> },
  ];
  return (
    <View style={local.many}>
      <View style={[local.round, local.project, { backgroundColor: colors.card }]}>
        <Pigeon size={88} />
      </View>
      {/* From the project to the middle of each card. */}
      <Svg width="100%" height={54} viewBox="0 0 348 54" fill="none">
        <Path
          d="M174 0V54M174 0C174 34 54 10 54 54M174 0C174 34 294 10 294 54"
          stroke={colors.accentText}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="1 7"
        />
      </Svg>
      <View style={local.cards}>
        {servers.map(({ name, sign }) => (
          <View key={name} style={[local.server, { backgroundColor: colors.card }]}>
            <View style={local.sign}>{sign}</View>
            <Txt kind="label" style={local.name}>
              {name}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  skip: { alignItems: "flex-end", paddingHorizontal: GUTTER },
  skipButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  page: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingBottom: 24,
  },
  words: { gap: 12 },
  art: { minHeight: 300, alignItems: "center", justifyContent: "center" },
  foot: { paddingHorizontal: GUTTER, gap: 20 },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  current: { width: 22 },
  start: { width: 334, maxWidth: "100%", height: 270 },
  photo: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  left: {
    position: "absolute",
    left: 12,
    top: 14,
    width: 140,
    height: 180,
    transform: [{ rotate: "-11deg" }],
  },
  right: {
    position: "absolute",
    right: 12,
    top: 14,
    width: 140,
    height: 180,
    transform: [{ rotate: "11deg" }],
  },
  lines: { padding: 20, gap: 12 },
  text: { height: 8, borderRadius: 4 },
  front: { position: "absolute", bottom: 0, alignSelf: "center", width: 160, height: 160 },
  small: { width: 56, height: 56, borderRadius: 14 },
  round: { borderRadius: 80, alignItems: "center", justifyContent: "center" },
  wide: { alignSelf: "stretch", gap: 14 },
  box: { borderRadius: 24, borderCurve: "continuous", padding: 18 },
  line: { flexDirection: "row", alignItems: "center", gap: 16 },
  cipher: { flex: 1, fontFamily: MONO, fontSize: 14, lineHeight: 21 },
  many: { alignSelf: "stretch", alignItems: "center", gap: 4 },
  project: { width: 120, height: 120 },
  cards: { flexDirection: "row", gap: 12, alignSelf: "stretch" },
  server: {
    flex: 1,
    borderRadius: 24,
    borderCurve: "continuous",
    paddingVertical: 16,
    paddingHorizontal: 4,
    alignItems: "center",
    gap: 10,
  },
  sign: { height: 40, justifyContent: "center" },
  flag: { fontSize: 30, lineHeight: 38 },
  name: { fontWeight: "600", textAlign: "center" },
});
