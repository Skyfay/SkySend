/** What SkySend is, in three pages. Shown before the first server is chosen, and from the settings. */
import { useRef, useState, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { Button, Icon, icons, styles, Txt, type IconName } from "./index";
import { above, Glow } from "./page";
import { GUTTER, MONO, useColors } from "./theme";

const PAGES = [
  { title: "intro.sendTitle", text: "intro.sendText", Art: Photos },
  { title: "intro.keyTitle", text: "intro.keyText", Art: Key },
  { title: "intro.endTitle", text: "intro.endText", Art: End },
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

/** Three photos, and the button that sends them. */
function Photos() {
  const colors = useColors();
  return (
    <View style={local.photos}>
      <Photo colors={["#7fb8dc", "#4f87ab", "#1f4f6e"]} style={local.left} />
      <Photo colors={["#c3a5da", "#8767ad", "#4a3773"]} style={local.right} />
      <Photo colors={["#ef8a80", "#5b4a86", "#2f2750"]} style={local.front} />
      <View style={[local.round, { backgroundColor: colors.accent }]}>
        <Icon name={icons.up} size={32} color={colors.onAccent} />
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
      <Note icon={icons.lock} text={t("intro.keyNote")} />
    </View>
  );
}

function Note({ icon, text }: { icon: IconName; text: string }) {
  const colors = useColors();
  return (
    <View style={local.note}>
      <Icon name={icon} size={18} color={colors.accentText} />
      <Txt kind="label" style={{ flexShrink: 1 }}>
        {text}
      </Txt>
    </View>
  );
}

/** What is left of a link. */
function End() {
  const { t } = useTranslation();
  const colors = useColors();
  const length = 2 * Math.PI * 80;
  return (
    <View style={{ alignItems: "center", gap: 28 }}>
      <View style={local.ring}>
        <Svg width={176} height={176} viewBox="0 0 176 176" fill="none">
          <Circle cx={88} cy={88} r={80} stroke={colors.control} strokeWidth={14} />
          <Circle
            cx={88}
            cy={88}
            r={80}
            stroke={colors.accent}
            strokeWidth={14}
            strokeLinecap="round"
            strokeDasharray={`${length * 0.78} ${length}`}
            transform="rotate(-90 88 88)"
          />
        </Svg>
        <View style={[StyleSheet.absoluteFill, local.middle]}>
          <Txt kind="title">{t("time.days", { count: 7 })}</Txt>
        </View>
      </View>
      <View style={local.signs}>
        {[icons.clock, icons.receive, icons.lock].map((icon, i) => (
          <View key={i} style={[local.sign, { backgroundColor: colors.card }]}>
            <Icon name={icon} size={22} color={colors.accentText} />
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
  photos: { width: 300, height: 260, alignItems: "center", justifyContent: "center" },
  photo: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  left: {
    position: "absolute",
    left: 4,
    top: 26,
    width: 138,
    height: 180,
    transform: [{ rotate: "-12deg" }],
  },
  right: {
    position: "absolute",
    right: 4,
    top: 22,
    width: 138,
    height: 180,
    transform: [{ rotate: "11deg" }],
  },
  front: { position: "absolute", left: 75, top: 20, width: 150, height: 196 },
  small: { width: 56, height: 56, borderRadius: 14 },
  round: {
    position: "absolute",
    bottom: 8,
    left: 114,
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  wide: { alignSelf: "stretch", gap: 14 },
  box: { borderRadius: 24, borderCurve: "continuous", padding: 18 },
  line: { flexDirection: "row", alignItems: "center", gap: 16 },
  cipher: { flex: 1, fontFamily: MONO, fontSize: 14, lineHeight: 21 },
  note: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  ring: { width: 176, height: 176 },
  middle: { alignItems: "center", justifyContent: "center" },
  signs: { flexDirection: "row", gap: 12 },
  sign: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
});
