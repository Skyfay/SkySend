/** The few building blocks every screen is made of. */
import * as Haptics from "expo-haptics";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { Children, Fragment, isValidElement, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { GUTTER, hasAccessory, isIOS, Raised, useColors, type Colors } from "./theme";

export type IconName = Exclude<SymbolViewProps["name"], string>;

/** SF Symbols on iOS, Material Symbols on Android. */
export const icons = {
  send: { ios: "paperplane.fill", android: "send" },
  receive: { ios: "arrow.down.circle.fill", android: "download" },
  server: { ios: "server.rack", android: "dns" },
  person: { ios: "person.fill", android: "person" },
  signOut: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  file: { ios: "doc", android: "draft" },
  folder: { ios: "folder", android: "folder" },
  offline: { ios: "wifi.slash", android: "wifi_off" },
  photo: { ios: "photo", android: "image" },
  note: { ios: "note.text", android: "notes" },
  plus: { ios: "plus", android: "add" },
  remove: { ios: "xmark", android: "close" },
  choose: { ios: "chevron.up.chevron.down", android: "unfold_more" },
  next: { ios: "chevron.right", android: "chevron_right" },
  share: { ios: "square.and.arrow.up", android: "share" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  paste: { ios: "doc.on.clipboard", android: "content_paste" },
  check: { ios: "checkmark", android: "check" },
  lock: { ios: "lock.fill", android: "lock" },
  eye: { ios: "eye", android: "visibility" },
  eyeOff: { ios: "eye.slash", android: "visibility_off" },
  trash: { ios: "trash", android: "delete" },
  open: { ios: "eye", android: "open_in_new" },
  key: { ios: "key.fill", android: "key" },
  code: { ios: "chevron.left.forwardslash.chevron.right", android: "code" },
  terminal: { ios: "terminal", android: "terminal" },
  more: { ios: "ellipsis.circle", android: "more_horiz" },
  devices: { ios: "laptopcomputer.and.iphone", android: "devices" },
  shield: { ios: "checkmark.shield.fill", android: "verified_user" },
  warning: { ios: "exclamationmark.triangle.fill", android: "warning" },
  wand: { ios: "wand.and.stars", android: "auto_fix_high" },
  refresh: { ios: "arrow.clockwise", android: "refresh" },
  down: { ios: "chevron.down", android: "keyboard_arrow_down" },
  video: { ios: "play.rectangle", android: "movie" },
  language: { ios: "globe", android: "language" },
  report: { ios: "exclamationmark.bubble", android: "flag" },
  info: { ios: "info.circle", android: "info" },
  clock: { ios: "clock", android: "schedule" },
  grip: { ios: "line.3.horizontal", android: "drag_indicator" },
} satisfies Record<string, IconName>;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  return (
    // On Android a symbol is a letter of a font, which a screen reader should not spell.
    <View importantForAccessibility="no-hide-descendants">
      <SymbolView name={name} size={size} tintColor={color} style={{ width: size, height: size }} />
    </View>
  );
}

/** A light tap for a choice, the way system controls answer. */
export const tap = () => void Haptics.selectionAsync();

type TextKind = "title" | "section" | "headline" | "body" | "label" | "small";

const textStyles = StyleSheet.create({
  section: { fontSize: 20, lineHeight: 25, fontWeight: "700" },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: isIOS ? 0.3 : 0 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 22 },
  label: { fontSize: 15, lineHeight: 20 },
  small: { fontSize: 13, lineHeight: 18 },
});

export function Txt({
  kind = "body",
  color = "text",
  style,
  lines,
  children,
  heading,
}: {
  kind?: TextKind;
  color?: keyof Colors;
  style?: StyleProp<TextStyle>;
  lines?: number;
  heading?: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <Text
      numberOfLines={lines}
      accessibilityRole={heading ? "header" : undefined}
      style={[textStyles[kind], { color: colors[color] }, style]}
    >
      {children}
    </Text>
  );
}

/** What the tile of a running transfer covers where the app draws it itself. */
const TILE_SPACE = 72;

/** The space between the keyboard and the field that has the focus. */
const KEYBOARD_GAP = 24;

/**
 * A scrolling page below the native header. A field moves only when the keyboard would cover it,
 * and only as far as it needs. The keyboard insets of React Native push it to the top on iOS.
 */
export function Page({
  children,
  refreshing = false,
  onRefresh,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const colors = useColors();
  const covered = useStore(job) !== null && !hasAccessory;
  return (
    <KeyboardAwareScrollView
      bottomOffset={KEYBOARD_GAP}
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh && (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.muted}
            colors={[colors.accentText]}
            progressBackgroundColor={colors.card}
          />
        )
      }
      style={{ backgroundColor: colors.page }}
      contentContainerStyle={[styles.page, covered && { paddingBottom: 32 + TILE_SPACE }]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      {children}
    </KeyboardAwareScrollView>
  );
}

/** The content of a sheet: its title, a button to leave it and tinted ground below its cards. */
export function Sheet({
  title,
  done,
  children,
}: {
  title: string;
  /** The label of the button on top, for a sheet that has no other way on. */
  done?: string;
  children: ReactNode;
}) {
  return (
    <Raised value={true}>
      <SheetBody title={title} done={done}>
        {children}
      </SheetBody>
    </Raised>
  );
}

function SheetBody({ title, done, children }: Parameters<typeof Sheet>[0]) {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAwareScrollView
      bottomOffset={KEYBOARD_GAP}
      showsVerticalScrollIndicator={false}
      style={{ backgroundColor: colors.page }}
      contentContainerStyle={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      <View style={styles.sheetHead}>
        <Txt kind="title" heading lines={2} style={styles.grow}>
          {title}
        </Txt>
        {done !== undefined && <Pill title={done} onPress={() => router.back()} />}
      </View>
      {children}
    </KeyboardAwareScrollView>
  );
}

/** A short button in a header. */
export function Pill({
  title,
  onPress,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: colors.accent },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={[textStyles.headline, { color: colors.onAccent }]}>{title}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  return <View style={[styles.card, { backgroundColor: colors.card }, style]}>{children}</View>;
}

/** Rows in one card with a line between them. */
export function Rows({ children }: { children: ReactNode }) {
  const colors = useColors();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <Card>
      {rows.map((row, i) => (
        <Fragment key={row.key}>
          {i > 0 && <View style={[styles.line, { backgroundColor: colors.line }]} />}
          {row}
        </Fragment>
      ))}
    </Card>
  );
}

export function Row({
  label,
  value,
  after,
  width,
  icon,
  onPress,
}: {
  icon?: IconName;
  onPress?: () => void;
  label: string;
  value?: string;
  after?: ReactNode;
  width?: number;
}) {
  const colors = useColors();
  const content = (
    <>
      {icon && <Icon name={icon} size={20} color={colors.muted} />}
      <Txt style={styles.grow}>{label}</Txt>
      {value !== undefined && (
        <Txt color="muted" lines={1} style={styles.value}>
          {value}
        </Txt>
      )}
      {after ?? (onPress && <Icon name={icons.next} size={14} color={colors.muted} />)}
    </>
  );
  if (!onPress) return <View style={[styles.row, { width }]}>{content}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: colors.fill }}
      style={({ pressed }) => [styles.row, pressed && isIOS && { backgroundColor: colors.fill }]}
    >
      {content}
    </Pressable>
  );
}

/** A row with a switch. */
export function SwitchRow({
  label,
  detail,
  icon,
  value,
  disabled,
  onChange,
}: {
  label: string;
  detail?: string;
  icon?: IconName;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const colors = useColors();
  return (
    <View style={styles.row}>
      {icon && <Icon name={icon} size={20} color={colors.muted} />}
      <View style={styles.grow}>
        <Txt>{label}</Txt>
        {detail && (
          <Txt kind="small" color="muted">
            {detail}
          </Txt>
        )}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, ...(isIOS ? {} : { false: colors.fill }) }}
        thumbColor={isIOS || !value ? undefined : colors.onAccent}
      />
    </View>
  );
}

/** A button of text only, for what matters less than the rest of the page. */
export function TextButton({
  title,
  icon,
  color = "accentText",
  onPress,
}: {
  title: string;
  icon?: IconName;
  color?: "accentText" | "danger" | "muted";
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
    >
      {icon && <Icon name={icon} size={18} color={colors[color]} />}
      <Text style={[textStyles.headline, { color: colors[color] }]}>{title}</Text>
    </Pressable>
  );
}

/** A file or link with its icon, two lines of text and something at the end. */
/** `flag` takes the place of the icon when there is one. */
export function ItemRow({
  icon,
  flag,
  title,
  detail,
  after,
  onPress,
}: {
  icon: IconName;
  flag?: string;
  title: string;
  detail: string;
  after?: ReactNode;
  onPress?: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      android_ripple={onPress ? { color: colors.fill } : undefined}
      style={({ pressed }) => [styles.item, pressed && isIOS && { backgroundColor: colors.fill }]}
    >
      <View style={[styles.badge, { backgroundColor: colors.soft }]}>
        {flag ? (
          <Text style={styles.flag} allowFontScaling={false}>
            {flag}
          </Text>
        ) : (
          <Icon name={icon} size={21} color={colors.accentText} />
        )}
      </View>
      <View style={styles.grow}>
        <Txt lines={1}>{title}</Txt>
        <Txt kind="label" color="muted" lines={2}>
          {detail}
        </Txt>
      </View>
      {after}
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
    >
      <Icon name={icon} size={18} color={colors.muted} />
    </Pressable>
  );
}

export function Button({
  title,
  icon,
  onPress,
  kind = "main",
  disabled = false,
  busy = false,
}: {
  title: string;
  icon?: IconName;
  onPress: () => void;
  kind?: "main" | "plain" | "danger";
  disabled?: boolean;
  busy?: boolean;
}) {
  const colors = useColors();
  const background = kind === "main" ? colors.accent : colors.fill;
  const color = kind === "main" ? colors.onAccent : kind === "danger" ? colors.danger : colors.text;
  return (
    <Pressable
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        icon && <Icon name={icon} size={19} color={color} />
      )}
      <Text style={[textStyles.headline, { color }]}>{title}</Text>
    </Pressable>
  );
}

export function Hint({
  children,
  danger,
  center,
}: {
  children: ReactNode;
  danger?: boolean;
  center?: boolean;
}) {
  return (
    <Txt
      kind="small"
      color={danger ? "danger" : "muted"}
      style={[styles.hint, center && { textAlign: "center" }]}
    >
      {children}
    </Txt>
  );
}

/** A message in its own box: a warning, or how something ended. */
export function Notice({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      style={[styles.notice, { backgroundColor: colors.warningSoft }]}
      accessibilityRole="alert"
    >
      <Icon name={icons.warning} size={18} color={colors.warning} />
      <Txt kind="label" color="warning" style={styles.grow}>
        {children}
      </Txt>
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Txt kind="label" color="muted" heading style={styles.section}>
      {children}
    </Txt>
  );
}

/** One line of input on a tinted field. */
export function Field(props: TextInputProps & { label: string }) {
  const colors = useColors();
  const { label, style, ...input } = props;
  return (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={colors.muted}
      selectionColor={colors.accent}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      {...input}
      style={[styles.field, { backgroundColor: colors.page, color: colors.text }, style]}
    />
  );
}

export function PasswordField(props: TextInputProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  return (
    <View style={styles.password}>
      <Field
        label={t("common.password")}
        placeholder={t("common.password")}
        secureTextEntry={!shown}
        // A password of a share is not an account of this app, so no keychain offers.
        textContentType="oneTimeCode"
        autoComplete="off"
        {...props}
        style={styles.grow}
      />
      <IconButton
        icon={shown ? icons.eyeOff : icons.eye}
        label={t(shown ? "common.hidePassword" : "common.showPassword")}
        onPress={() => setShown(!shown)}
      />
    </View>
  );
}

export const styles = StyleSheet.create({
  page: { paddingHorizontal: GUTTER, paddingTop: 8, paddingBottom: 32, gap: 16 },
  sheet: { paddingHorizontal: GUTTER, paddingTop: 24, gap: 16 },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  pill: { minHeight: 40, borderRadius: 20, paddingHorizontal: 18, justifyContent: "center" },
  card: { borderRadius: 26, borderCurve: "continuous", overflow: "hidden" },
  padded: { padding: 16, gap: 14 },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  item: {
    minHeight: 64,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  flag: { fontSize: 24, lineHeight: 30 },
  badge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  value: { flexShrink: 1 },
  textButton: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  grow: { flex: 1 },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  button: {
    minHeight: 54,
    borderRadius: 27,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.4 },
  hint: { paddingHorizontal: 16 },
  section: { paddingHorizontal: 16, marginBottom: -8, marginTop: 4, fontWeight: "600" },
  field: {
    minHeight: 50,
    borderRadius: 16,
    borderCurve: "continuous",
    paddingHorizontal: 16,
    fontSize: 17,
  },
  password: { flexDirection: "row", alignItems: "center" },
  notice: {
    flexDirection: "row",
    gap: 10,
    borderRadius: 18,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
