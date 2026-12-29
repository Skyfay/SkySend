/**
 * The three grounds a screen stands on: a tab, a page and a sheet. Each brings its own head, and
 * no screen uses the header of the system. Its scroll views rest at a negative offset below that
 * header, and React Native puts them back to zero on its own, which made the content jump.
 */
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaListener, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { hostOf } from "@/lib/format";
import { job } from "@/lib/job";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Icon, icons, RoundButton, styles, Txt } from "./index";
import { GUTTER, isIOS, useColors } from "./theme";

/** The space between the keyboard and the field that has the focus. */
const KEYBOARD_GAP = 24;

/** What every scroll view has in common. */
const scrolling = {
  contentInsetAdjustmentBehavior: "never",
  showsVerticalScrollIndicator: false,
  keyboardShouldPersistTaps: "handled",
  keyboardDismissMode: "interactive",
} as const;

/** The tab bar of iOS floats above the content, the one of Android ends it. */
const TAB_BAR = isIOS ? 72 : 0;
/** What the tile of a running transfer covers above it. */
const TILE = 72;

/**
 * The padding of what goes up to both sides. On an iPhone Duo the status bar and the tab bar can
 * stand at the right, so the sides are not free either.
 */
const besides = ({ left, right }: { left: number; right: number }) => ({
  paddingLeft: left + GUTTER,
  paddingRight: right + GUTTER,
});

/**
 * What stays free at the top. Where the status bar stands at the side, nothing else keeps the
 * title away from the edge and its round corners.
 */
export const above = ({ top }: { top: number }) => Math.max(top, 16);

/** The first page of a tab. Its title scrolls away with the content. */
export function TabPage({
  title,
  server = false,
  glow = server,
  refreshing = false,
  onRefresh,
  footer,
  children,
}: {
  title: string;
  /** Shows the server in use, where it matters. */
  server?: boolean;
  /** The light from above, where a page starts something. */
  glow?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** What stays in reach at the bottom of a page without the tab bar. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const busy = useStore(job) !== null;
  const [scrolled, setScrolled] = useState(false);
  const bottom = isIOS && !footer ? insets.bottom + TAB_BAR : 0;
  return (
    <View style={[local.page, { backgroundColor: colors.page }]}>
      {/* Stays the first view, so the tab bar finds it and gets small while it scrolls. */}
      <KeyboardAwareScrollView
        {...scrolling}
        bottomOffset={KEYBOARD_GAP}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          const now = nativeEvent.contentOffset.y > 8;
          if (now !== scrolled) setScrolled(now);
        }}
        refreshControl={
          onRefresh && (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              progressViewOffset={insets.top}
              tintColor={colors.muted}
              colors={[colors.accentText]}
              progressBackgroundColor={colors.card}
            />
          )
        }
        contentContainerStyle={[
          besides(insets),
          { paddingTop: above(insets) + 12, paddingBottom: bottom + (busy ? TILE : 0) + 24 },
        ]}
      >
        {glow && <Glow />}
        <View style={[styles.column, local.content]}>
          {server && <ServerPill />}
          <Txt kind="large" heading>
            {title}
          </Txt>
          {children}
        </View>
      </KeyboardAwareScrollView>
      {footer && (
        <View style={[besides(insets), local.under, { paddingBottom: insets.bottom + 16 }]}>
          <View style={[styles.column, local.stack]}>{footer}</View>
        </View>
      )}
      {/* What scrolls by does not mix with the clock. */}
      {scrolled && (
        <View style={[local.status, { height: insets.top, backgroundColor: colors.page }]} />
      )}
    </View>
  );
}

/** A page that was opened from another one. */
export function Page({
  title,
  close = false,
  right,
  footer,
  children,
}: {
  title: string;
  /** For something new that is put together, instead of a way back. */
  close?: boolean;
  right?: ReactNode;
  /** The main button, always in reach at the bottom. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        local.page,
        {
          backgroundColor: colors.page,
          paddingTop: above(insets),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View style={local.pageHead}>
        <Head title={title} icon={close ? "remove" : "back"} right={right} />
      </View>
      <KeyboardAwareScrollView
        {...scrolling}
        bottomOffset={KEYBOARD_GAP}
        contentContainerStyle={[
          local.beside,
          local.below,
          { paddingBottom: (footer ? 0 : insets.bottom) + 24 },
        ]}
      >
        <View style={[styles.column, local.content]}>{children}</View>
      </KeyboardAwareScrollView>
      {footer && (
        <View style={[local.footer, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.column}>{footer}</View>
        </View>
      )}
    </View>
  );
}

/** A sheet of the system. Pulling it down closes it as well, so it needs no strip on top. */
export function Sheet({
  title = "",
  right,
  hero,
  below = 0,
  children,
}: {
  title?: string;
  right?: ReactNode;
  /** A picture that fills the top of the sheet, below its buttons. */
  hero?: ReactNode;
  /** What has to stay visible below the field that has the focus, like its button. */
  below?: number;
  children: ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  // The insets are the ones of the window, but a sheet can stand in the middle of it, away from
  // its sides. The scroll view has to stay the first view of a sheet, so its head measures them.
  // On Android a sheet is as wide as the window, and measured while it moves in it says nothing.
  const [atLeft, setAtLeft] = useState(insets.left);
  const [atRight, setAtRight] = useState(insets.right);
  const own = isIOS ? { left: atLeft, right: atRight } : insets;
  const sides = besides(own);
  return (
    <KeyboardAwareScrollView
      {...scrolling}
      bottomOffset={KEYBOARD_GAP + below}
      stickyHeaderIndices={[0]}
      style={{ backgroundColor: colors.page }}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View style={[local.sheetHead, sides, !hero && { backgroundColor: colors.page }]}>
        {isIOS && (
          <SafeAreaListener
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
            onChange={(measured) => {
              setAtLeft(measured.insets.left);
              setAtRight(measured.insets.right);
            }}
          />
        )}
        <Head title={title} icon="remove" right={right} />
      </View>
      {hero && (
        <View style={[local.hero, { paddingLeft: own.left, paddingRight: own.right }]}>{hero}</View>
      )}
      <View style={[sides, hero ? local.belowHero : local.below]}>
        <View style={[styles.column, local.content]}>{children}</View>
      </View>
    </KeyboardAwareScrollView>
  );
}

/** The way out, the title and what else there is, in one line. */
function Head({
  title,
  icon,
  right,
}: {
  title: string;
  icon: "back" | "remove";
  right?: ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <View style={[styles.column, local.head]}>
      <View style={local.side}>
        <RoundButton
          icon={icons[icon]}
          label={t(icon === "back" ? "common.back" : "common.close")}
          onPress={() => router.canGoBack() && router.back()}
        />
      </View>
      <Txt kind="headline" heading lines={1} style={local.title}>
        {title}
      </Txt>
      <View style={[local.side, local.end]}>{right}</View>
    </View>
  );
}

/** The server in use. A tap chooses another one. */
function ServerPill() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server } = useStore(settings);
  if (!server) return null;
  return (
    <Pressable
      onPress={() => router.push("/server")}
      accessibilityRole="button"
      accessibilityLabel={`${t("server.switch")}, ${hostOf(server)}`}
      style={({ pressed }) => [
        local.server,
        { backgroundColor: colors.control },
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icons.server} size={17} color={colors.text} />
      <Txt kind="label" lines={1} style={local.host}>
        {hostOf(server)}
      </Txt>
      <Icon name={icons.down} size={14} color={colors.text} />
    </Pressable>
  );
}

/** The part of the glow that shows, and what follows above it when the page is pulled down. */
const GLOW = 320;
const PULLED = 640;

/** The color of the instance, as light from above. */
export function Glow() {
  const { accent } = useColors();
  return (
    <View style={local.glow} pointerEvents="none">
      <Svg
        width="100%"
        height="100%"
        preserveAspectRatio="none"
        viewBox={`0 ${-PULLED} 100 ${PULLED + GLOW}`}
      >
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="0%" rx="85%" ry="100%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.24} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          {/* Goes on with the colors of the upper edge, so no line shows there. */}
          <LinearGradient id="above" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={accent} stopOpacity={0.24 * (1 - 50 / 85)} />
            <Stop offset="0.5" stopColor={accent} stopOpacity={0.24} />
            <Stop offset="1" stopColor={accent} stopOpacity={0.24 * (1 - 50 / 85)} />
          </LinearGradient>
        </Defs>
        <Rect y={-PULLED} width={100} height={PULLED} fill="url(#above)" />
        <Rect width={100} height={GLOW} fill="url(#glow)" />
      </Svg>
    </View>
  );
}

const HEAD = 44;
const local = StyleSheet.create({
  page: { flex: 1 },
  content: { gap: 16 },
  beside: { paddingHorizontal: GUTTER },
  below: { paddingTop: 12 },
  belowHero: { paddingTop: 16 },
  status: { position: "absolute", top: 0, left: 0, right: 0 },
  pageHead: { paddingHorizontal: GUTTER, paddingVertical: 8 },
  sheetHead: { paddingTop: 16, paddingBottom: 8 },
  hero: { marginTop: -(16 + HEAD + 8) },
  footer: { paddingHorizontal: GUTTER, paddingTop: 8 },
  under: { paddingTop: 8 },
  stack: { gap: 14 },
  head: { minHeight: HEAD, flexDirection: "row", alignItems: "center", gap: 8 },
  side: { minWidth: HEAD, flexGrow: 1, flexBasis: 0, alignItems: "flex-start" },
  end: { alignItems: "flex-end" },
  title: { flexShrink: 1, textAlign: "center" },
  server: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: 44,
    borderRadius: 22,
    paddingLeft: 16,
    paddingRight: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  host: { fontWeight: "600", flexShrink: 1 },
  glow: { position: "absolute", top: -PULLED, left: 0, right: 0, height: PULLED + GLOW },
});
