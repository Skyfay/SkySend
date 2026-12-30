/** A row that shows a button to delete it when it is pulled to the left. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import { Txt } from "./index";
import { useColors } from "./theme";

export function SwipeRow({ onDelete, children }: { onDelete: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <Swipeable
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
      <View style={{ backgroundColor: colors.card }}>{children}</View>
    </Swipeable>
  );
}

const local = StyleSheet.create({
  delete: { width: 110, alignItems: "center", justifyContent: "center" },
});
