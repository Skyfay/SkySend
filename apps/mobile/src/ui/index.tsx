/** The few building blocks every screen is made of. */
import * as Haptics from "expo-haptics";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { Children, Fragment, isValidElement, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { isIOS, useColors, type Colors } from "./theme";

export type IconName = Exclude<SymbolViewProps["name"], string>;

/** SF Symbols on iOS, Material Symbols on Android. */
export const icons = {
  send: { ios: "paperplane.fill", android: "send" },
  receive: { ios: "arrow.down.circle.fill", android: "download" },
  server: { ios: "server.rack", android: "dns" },
  /** Servers other people run, and one of your own. */
  community: { ios: "person.2", android: "group" },
  home: { ios: "house", android: "home" },
  guide: { ios: "book", android: "menu_book" },
  person: { ios: "person.fill", android: "person" },
  signOut: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  file: { ios: "doc", android: "draft" },
  several: { ios: "square.on.square", android: "filter_none" },
  mail: { ios: "envelope", android: "mail" },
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
  /** What opens in the browser. */
  outside: { ios: "arrow.up.right", android: "arrow_outward" },
  key: { ios: "key.fill", android: "key" },
  code: { ios: "chevron.left.forwardslash.chevron.right", android: "code" },
  terminal: { ios: "terminal", android: "terminal" },
  login: { ios: "person.text.rectangle", android: "badge" },
  wifi: { ios: "wifi", android: "wifi" },
  braces: { ios: "curlybraces", android: "data_object" },
  bank: { ios: "building.columns", android: "account_balance" },
  door: { ios: "door.left.hand.closed", android: "door_front" },
  hideKeyboard: { ios: "keyboard.chevron.compact.down", android: "keyboard_hide" },
  more: { ios: "ellipsis", android: "more_horiz" },
  devices: { ios: "laptopcomputer.and.iphone", android: "devices" },
  shield: { ios: "checkmark.shield.fill", android: "verified_user" },
  warning: { ios: "exclamationmark.triangle.fill", android: "warning" },
  wand: { ios: "wand.and.stars", android: "auto_fix_high" },
  refresh: { ios: "arrow.clockwise", android: "refresh" },
  down: { ios: "chevron.down", android: "keyboard_arrow_down" },
  play: { ios: "play.fill", android: "play_arrow" },
  language: { ios: "globe", android: "language" },
  log: { ios: "stethoscope", android: "troubleshoot" },
  report: { ios: "exclamationmark.bubble", android: "flag" },
  info: { ios: "info.circle", android: "info" },
  clock: { ios: "clock", android: "schedule" },
  back: { ios: "chevron.left", android: "arrow_back" },
  up: { ios: "arrow.up", android: "arrow_upward" },
  camera: { ios: "camera", android: "photo_camera" },
  qr: { ios: "qrcode", android: "qr_code_2" },
  link: { ios: "link", android: "link" },
  storage: { ios: "internaldrive", android: "storage" },
  text: { ios: "textformat", android: "title" },
  grip: { ios: "line.3.horizontal", android: "drag_indicator" },
} satisfies Record<string, IconName>;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  const { fontScale } = useWindowDimensions();
  return (
    // On Android a symbol is a letter of a font, which a screen reader should not spell and which
    // would outgrow its place with large letters.
    <View importantForAccessibility="no-hide-descendants">
      <SymbolView
        name={name}
        size={isIOS ? size : size / fontScale}
        tintColor={color}
        style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      />
    </View>
  );
}

/** A light tap for a choice, the way system controls answer. */
export const tap = () => void Haptics.selectionAsync();

type TextKind = "large" | "title" | "section" | "headline" | "body" | "label" | "small";

const textStyles = StyleSheet.create({
  large: { fontSize: 32, lineHeight: 38, fontWeight: "700", letterSpacing: isIOS ? 0.2 : -0.4 },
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
  cut,
  children,
  heading,
}: {
  kind?: TextKind;
  color?: keyof Colors;
  style?: StyleProp<TextStyle>;
  lines?: number;
  /** Where a line that is too long loses something, the end if left out. */
  cut?: "middle";
  heading?: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <Text
      numberOfLines={lines}
      ellipsizeMode={cut}
      accessibilityRole={heading ? "header" : undefined}
      style={[textStyles[kind], { color: colors[color] }, style]}
    >
      {children}
    </Text>
  );
}

/** A short button in the head of a page. The one that leads on has the color. */
export function Pill({
  title,
  onPress,
  disabled = false,
  plain = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  plain?: boolean;
}) {
  const colors = useColors();
  const off = plain || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: off ? colors.control : colors.accent },
        pressed && styles.pressed,
      ]}
    >
      <Txt kind="headline" lines={1} color={disabled ? "muted" : off ? "text" : "onAccent"}>
        {title}
      </Txt>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  return <View style={[styles.card, { backgroundColor: colors.card }, style]}>{children}</View>;
}

/** Rows in one card with a line between them, which starts where the text does. */
export function Rows({
  children,
  inset = 56,
  head,
  style,
}: {
  children: ReactNode;
  inset?: number;
  /** What stands above the rows in the same card. */
  head?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <Card style={style}>
      {head}
      {rows.map((row, i) => (
        <Fragment key={row.key}>
          {i > 0 && (
            <View style={[styles.line, { marginLeft: inset, backgroundColor: colors.line }]} />
          )}
          {row}
        </Fragment>
      ))}
    </Card>
  );
}

/** Where the line starts between rows with a preview, and between rows without anything. */
export const INSET = { item: 78, plain: 18 };

export function Row({
  label,
  value,
  after,
  width,
  icon,
  sign,
  color = "text",
  onPress,
}: {
  icon?: IconName;
  /** In place of an icon of the system. */
  sign?: ReactNode;
  onPress?: () => void;
  label: string;
  value?: string;
  after?: ReactNode;
  width?: number;
  color?: "text" | "accentText" | "danger";
}) {
  const colors = useColors();
  const content = (
    <>
      {icon ? <Icon name={icon} size={22} color={colors[color]} /> : sign}
      <Txt color={color} style={value === undefined ? styles.grow : styles.name}>
        {label}
      </Txt>
      {value !== undefined && (
        <Txt color="muted" lines={1} style={styles.value}>
          {value}
        </Txt>
      )}
      {after === undefined ? onPress && <Chevron /> : after}
    </>
  );
  if (!onPress) return <View style={[styles.row, { width }]}>{content}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: colors.control }}
      style={({ pressed }) => [styles.row, pressed && isIOS && { backgroundColor: colors.control }]}
    >
      {content}
    </Pressable>
  );
}

export function Chevron() {
  return <Icon name={icons.next} size={14} color={useColors().muted} />;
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
      {icon && <Icon name={icon} size={22} color={colors.text} />}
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
        // On iOS a switch stands at the top of its row unless told otherwise.
        style={styles.switch}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, ...(isIOS ? {} : { false: colors.control }) }}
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

/** The square in front of an entry: a sign, a flag or a preview in its place. */
export function Sign({
  icon,
  flag,
  text,
  chosen = false,
  small = false,
  children,
}: {
  icon?: IconName;
  flag?: string;
  text?: string;
  /** Marks the one that is chosen, where only one can be. */
  chosen?: boolean;
  small?: boolean;
  /** A drawing in place of a sign of the system. */
  children?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={[styles.sign, small && styles.smallSign, { backgroundColor: colors.control }]}>
      {flag ? (
        <Text style={small ? styles.smallFlag : styles.flag} allowFontScaling={false}>
          {flag}
        </Text>
      ) : text ? (
        <Txt kind="headline">{text}</Txt>
      ) : (
        (children ?? (icon && <Icon name={icon} size={small ? 20 : 24} color={colors.text} />))
      )}
      {chosen && (
        <View
          style={[styles.chosen, { backgroundColor: colors.accent, borderColor: colors.solid }]}
        >
          <Icon name={icons.check} size={13} color={colors.onAccent} />
        </View>
      )}
    </View>
  );
}

/** An entry of a list: its preview or sign, two lines of text and something at the end. */
export function ItemRow({
  sign,
  title,
  detail,
  warning = false,
  dim = false,
  after,
  selected,
  remove,
  info,
  onPress,
}: {
  sign: ReactNode;
  title: string;
  detail: string;
  /** The second line says that something is wrong. */
  warning?: boolean;
  /** Grayed out, since it does not work right now. Without `onPress` it cannot be chosen either. */
  dim?: boolean;
  after?: ReactNode;
  /** Whether it is the one in use, where the row stands for a choice. */
  selected?: boolean;
  /** For screen readers, where a swipe takes the row away. */
  remove?: { label: string; onPress: () => void };
  /** A button of its own at the end, which tells more and works for a grayed out row as well. */
  info?: { label: string; onPress: () => void };
  onPress?: () => void;
}) {
  const colors = useColors();
  const row = (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={{ selected, disabled: dim && !onPress }}
      accessibilityActions={remove && [{ name: "remove", label: remove.label }]}
      onAccessibilityAction={remove?.onPress}
      android_ripple={onPress ? { color: colors.control } : undefined}
      style={({ pressed }) => [
        styles.item,
        pressed && isIOS && { backgroundColor: colors.control },
      ]}
    >
      {dim ? <View style={styles.dim}>{sign}</View> : sign}
      <View style={styles.grow}>
        <Txt lines={1} color={dim ? "muted" : "text"}>
          {title}
        </Txt>
        <Txt kind="label" color={warning ? "warning" : "muted"} lines={2}>
          {detail}
        </Txt>
      </View>
      {after === undefined && onPress ? (
        <View style={styles.after}>
          <Chevron />
        </View>
      ) : (
        after
      )}
    </Pressable>
  );
  if (!info) return row;
  // Next to the row and not in it, so a screen reader finds both.
  return (
    <View style={styles.withInfo}>
      <View style={styles.grow}>{row}</View>
      <InfoButton {...info} />
    </View>
  );
}

/** Tells more about what stands in front of it. */
export function InfoButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={styles.info}>
      <RoundButton icon={icons.info} label={label} size={34} color="muted" onPress={onPress} />
    </View>
  );
}

/** A large choice at the start of something: what it is, and where it leads. */
export function Tile({
  icon,
  title,
  detail,
  busy = false,
  disabled = false,
  style,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Left out where a menu around it takes the tap. */
  onPress?: () => void;
}) {
  const colors = useColors();
  const look = [styles.tile, { backgroundColor: colors.card }, disabled && styles.disabled, style];
  const content = (
    <>
      {busy ? (
        <ActivityIndicator color={colors.accentText} />
      ) : (
        <Icon name={icon} size={32} color={colors.accentText} />
      )}
      <View>
        <Txt kind="headline">{title}</Txt>
        <Txt kind="label" color="muted" lines={3}>
          {detail}
        </Txt>
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View
        style={look}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${detail}`}
        accessibilityState={{ disabled }}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      disabled={busy || disabled}
      accessibilityRole="button"
      style={({ pressed }) => [look, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

/** A round button. On a page or a card it lies on its own ground. */
export function RoundButton({
  icon,
  label,
  size = 44,
  color = "text",
  ground = "control",
  disabled = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  size?: number;
  color?: "text" | "muted" | "danger";
  /** `onPicture` where it lies on a picture, `float` where the page scrolls by below it. */
  ground?: "control" | "onPicture" | "float";
  disabled?: boolean;
  /** Left out where a menu around it takes the tap. */
  onPress?: () => void;
}) {
  const colors = useColors();
  const look = {
    width: size,
    height: size,
    borderRadius: size / 2,
    backgroundColor: colors[ground],
    alignItems: "center",
    justifyContent: "center",
  } as const;
  // A small one needs a larger sign to be readable.
  const sign = (
    <Icon name={icon} size={Math.round(size * (size < 40 ? 0.6 : 0.42))} color={colors[color]} />
  );
  if (!onPress) {
    return (
      <View
        style={[look, disabled && styles.disabled]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
      >
        {sign}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      hitSlop={(48 - size) / 2}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [look, pressed && styles.pressed]}
    >
      {sign}
    </Pressable>
  );
}

/** What else can be done with something, side by side below the main button. */
export function Actions({ children }: { children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

export function Action({
  icon,
  label,
  danger = false,
  busy = false,
  disabled = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        styles.action,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <View style={[styles.actionSign, { backgroundColor: colors.control }]}>
        {busy ? (
          <ActivityIndicator color={colors.text} />
        ) : (
          <Icon name={icon} size={23} color={danger ? colors.danger : colors.text} />
        )}
      </View>
      <Txt kind="small" lines={2} color={danger ? "danger" : "muted"} style={styles.center}>
        {label}
      </Txt>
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
      <Icon name={icon} size={20} color={colors.muted} />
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
  const background = kind === "main" ? colors.accent : colors.control;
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
export function Notice({
  children,
  action,
}: {
  children: ReactNode;
  /** What puts an end to it. */
  action?: { title: string; onPress: () => void };
}) {
  const colors = useColors();
  return (
    <View
      style={[styles.notice, { backgroundColor: colors.warningSoft }]}
      accessibilityRole="alert"
    >
      <Icon name={icons.warning} size={18} color={colors.warning} />
      <View style={[styles.grow, { gap: 10 }]}>
        <Txt kind="label" color="warning">
          {children}
        </Txt>
        {action && (
          <Pressable onPress={action.onPress} hitSlop={12} accessibilityRole="button">
            <Txt kind="label" color="warning" style={{ fontWeight: "700" }}>
              {action.title}
            </Txt>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** How far something is, `part` from 0 to 1. */
export function ProgressBar({ part, thin = false }: { part: number; thin?: boolean }) {
  const colors = useColors();
  const height = thin ? 6 : 10;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.floor(part * 100) }}
      style={{
        height,
        borderRadius: height / 2,
        overflow: "hidden",
        backgroundColor: colors.control,
      }}
    >
      <View style={{ height, width: `${part * 100}%`, backgroundColor: colors.accent }} />
    </View>
  );
}

/** The heading of a part of a page, with a way to see all of it. */
export function SectionTitle({
  children,
  more,
  onMore,
}: {
  children: ReactNode;
  more?: string;
  onMore?: () => void;
}) {
  return (
    <View style={styles.section}>
      <Txt kind="section" heading style={styles.grow}>
        {children}
      </Txt>
      {more !== undefined && onMore && (
        <Pressable onPress={onMore} hitSlop={12} accessibilityRole="button">
          <Txt kind="headline" color="accentText">
            {more}
          </Txt>
        </Pressable>
      )}
    </View>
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
      style={[styles.field, { backgroundColor: colors.control, color: colors.text }, style]}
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
  pill: { minHeight: 44, borderRadius: 22, paddingHorizontal: 18, justifyContent: "center" },
  card: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  padded: { padding: 16, gap: 14 },
  line: { height: StyleSheet.hairlineWidth },
  row: {
    minHeight: 56,
    paddingLeft: 18,
    paddingRight: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  dim: { opacity: 0.4 },
  item: {
    minHeight: 72,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  // Next to a value, which gives way first.
  name: { flexShrink: 0, maxWidth: "65%" },
  after: { paddingRight: 8 },
  sign: {
    width: 52,
    height: 52,
    borderRadius: 14,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  flag: { fontSize: 28, lineHeight: 34 },
  smallSign: { width: 40, height: 40, borderRadius: 12 },
  smallFlag: { fontSize: 22, lineHeight: 27 },
  chosen: {
    position: "absolute",
    right: -7,
    bottom: -7,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  withInfo: { flexDirection: "row", alignItems: "center" },
  info: { paddingLeft: 4, paddingRight: 14 },
  tiles: { flexDirection: "row", gap: 12 },
  tile: {
    flex: 1,
    minHeight: 128,
    borderRadius: 24,
    borderCurve: "continuous",
    padding: 16,
    alignItems: "flex-start",
    gap: 20,
  },
  actions: { flexDirection: "row", gap: 8 },
  action: { flex: 1, alignItems: "center", gap: 8 },
  actionSign: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  value: { flexGrow: 1, flexShrink: 1, textAlign: "right" },
  textButton: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  /** What a wide window holds stays together in the middle, so a row does not fall apart. */
  column: { width: "100%", maxWidth: 720, alignSelf: "center" },
  grow: { flex: 1 },
  switch: { alignSelf: "center" },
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
  hint: { paddingHorizontal: 6 },
  section: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 4,
    marginBottom: -4,
    marginTop: 4,
  },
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
