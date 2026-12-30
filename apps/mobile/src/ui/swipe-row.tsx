/** A row that shows a button to delete it when it is pulled to the left. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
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
      renderRightActions={(_progress, moved) => (
        <Beside moved={moved}>
          <Pressable
            onPress={onDelete}
            accessibilityRole="button"
            // It is there all the time, beside the row.
            importantForAccessibility={open ? "yes" : "no-hide-descendants"}
            accessibilityElementsHidden={!open}
            style={[local.delete, { backgroundColor: colors.danger }]}
          >
            <Txt kind="headline" color="page">
              {t("common.delete")}
            </Txt>
          </Pressable>
        </Beside>
      )}
    >
      {children}
    </Swipeable>
  );
}

const WIDTH = 110;

/** Comes in together with the row, since a button below it would show through. */
function Beside({ moved, children }: { moved: SharedValue<number>; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, WIDTH + moved.value) }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

const local = StyleSheet.create({
  delete: { flex: 1, width: WIDTH, alignItems: "center", justifyContent: "center" },
});
