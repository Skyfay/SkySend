/** What the cards of a note are made of, while it is written and once it arrived. */
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import type { Choice } from "@/lib/note-templates";
import { Icon } from "./index";
import { lookOf } from "./note-types";
import { MONO, useColors } from "./theme";

/** The sign of a kind of block, on a ground in its color. */
export function KindSign({ choice }: { choice: Choice }) {
  const colors = useColors();
  const { icon, hue } = lookOf(choice);
  return (
    <View style={[local.sign, { backgroundColor: colors[`${hue}Soft`] }]}>
      <Icon name={icon} size={22} color={colors[hue]} />
    </View>
  );
}

/** The ground of one field, with a ring around it while someone types in it. */
export function Well({
  focused = false,
  style,
  children,
}: {
  focused?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <View
      style={[
        local.well,
        { backgroundColor: colors.control, borderColor: focused ? colors.accent : colors.control },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** What stands in place of a secret. Always the same, so it does not tell how long the secret is. */
export const DOTS = "••••••••••";

export const cardStyles = StyleSheet.create({
  head: {
    flex: 1,
    minHeight: 64,
    paddingLeft: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  /** The wells of a card, one below the other. */
  wells: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  /** What stands in a well: the field, and its buttons at the end. */
  line: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 12,
    paddingRight: 4,
  },
  text: { fontSize: 17, lineHeight: 24 },
  mono: { fontFamily: MONO, fontSize: 15, lineHeight: 21 },
  code: { fontFamily: MONO, fontSize: 14, lineHeight: 21, padding: 12 },
});

const local = StyleSheet.create({
  sign: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  well: { borderRadius: 16, borderCurve: "continuous", borderWidth: 2, overflow: "hidden" },
});
