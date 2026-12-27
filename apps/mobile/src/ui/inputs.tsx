/** The fields of the note sheets. */
import type { ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { SegmentedControl } from "@expo/ui/community/segmented-control";
import { styles, tap, Txt } from "./index";
import { isIOS, MONO, useColors } from "./theme";

/** An input in a row, with its name in small above it. */
export function LabeledInput({
  label,
  mono,
  after,
  style,
  ...input
}: TextInputProps & { label: string; mono?: boolean; after?: ReactNode }) {
  const colors = useColors();
  return (
    <View style={local.labeled}>
      <View style={styles.grow}>
        <Txt kind="small" color="muted">
          {label}
        </Txt>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          {...(mono ? { autoCapitalize: "none", autoCorrect: false, spellCheck: false } : {})}
          {...input}
          style={[local.input, mono && local.mono, { color: colors.text }, style]}
        />
      </View>
      {after}
    </View>
  );
}

/** Several lines of code or of a key. */
export function CodeInput({ style, ...input }: TextInputProps) {
  const colors = useColors();
  return (
    <TextInput
      multiline
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      placeholderTextColor={colors.muted}
      selectionColor={colors.accent}
      {...input}
      style={[local.code, { color: colors.text, backgroundColor: colors.card }, style]}
    />
  );
}

export function Segments({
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

/** One choice of several, on or off. */
export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [
        local.chip,
        { backgroundColor: on ? colors.soft : colors.card },
        pressed && styles.pressed,
      ]}
    >
      <Txt kind="label" color={on ? "accentText" : "text"}>
        {label}
      </Txt>
    </Pressable>
  );
}

export const chips = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

const local = StyleSheet.create({
  labeled: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    paddingRight: 8,
    paddingTop: 10,
  },
  input: { fontSize: 17, minHeight: 36, paddingHorizontal: 0, paddingTop: 2, paddingBottom: 8 },
  mono: { fontFamily: MONO, fontSize: 16 },
  code: {
    minHeight: 180,
    borderRadius: 22,
    borderCurve: "continuous",
    padding: 16,
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  chip: { minHeight: 40, borderRadius: 20, paddingHorizontal: 14, justifyContent: "center" },
});
