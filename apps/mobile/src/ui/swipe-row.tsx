/** A row that shows a button to delete it when it is pulled to the left. */
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { Icon, icons, styles, Txt } from "./index";
import { useColors } from "./theme";

export function SwipeRow({
  onDelete,
  minus,
  children,
}: {
  onDelete: () => void;
  /** Says what goes, for a sign in front that shows the button without the gesture. */
  minus?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const swipe = useRef<SwipeableMethods>(null);
  const [open, setOpen] = useState(false);
  const toggle = () => (open ? swipe.current?.close() : swipe.current?.openRight());
  return (
    <Swipeable
      ref={swipe}
      friction={2}
      overshootRight={false}
      onSwipeableWillOpen={() => setOpen(true)}
      onSwipeableWillClose={() => setOpen(false)}
      renderRightActions={() => (
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          // It is there all the time, below the row.
          importantForAccessibility={open ? "yes" : "no-hide-descendants"}
          accessibilityElementsHidden={!open}
          style={[local.delete, { backgroundColor: colors.danger }]}
        >
          <Txt kind="headline" color="page">
            {t("common.delete")}
          </Txt>
        </Pressable>
      )}
    >
      <View style={[local.row, { backgroundColor: colors.card }]}>
        {minus !== undefined && (
          <Pressable
            onPress={toggle}
            accessibilityRole="button"
            accessibilityLabel={minus}
            hitSlop={12}
            style={[local.minus, { backgroundColor: colors.danger }]}
          >
            <Icon name={icons.minus} size={15} color={colors.page} />
          </Pressable>
        )}
        <View style={styles.grow}>{children}</View>
      </View>
    </Swipeable>
  );
}

const local = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  minus: {
    width: 26,
    height: 26,
    marginLeft: 14,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  delete: { width: 110, alignItems: "center", justifyContent: "center" },
});
