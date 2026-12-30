/** What floats above the note: the way back for a deleted block, and one to put the keyboard away. */
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, Keyboard, Pressable, StyleSheet, View } from "react-native";
import { KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { removedBlock, restoreBlock } from "@/lib/outgoing";
import { useStore } from "@/lib/store";
import { icons, RoundButton, styles, Txt } from "./index";
import { useBlockText } from "./note-types";
import { GUTTER, isIOS, useColors } from "./theme";

/** How long a deleted block can come back. */
const UNDO_MS = 8000;

export function NoteFloats() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { titleOf } = useBlockText();
  const removed = useStore(removedBlock);
  const typing = useKeyboardState((state) => state.isVisible);
  const text = removed && t("note.removed", { name: titleOf(removed.draft) });
  useEffect(() => {
    if (!removed || !text) return;
    AccessibilityInfo.announceForAccessibility(text);
    const timer = setTimeout(() => removedBlock.set(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [removed, text]);
  // Android has a button of its own for the keyboard.
  const canHide = isIOS && typing;
  if (!removed && !canHide) return null;
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      offset={{ closed: 0, opened: insets.bottom }}
      style={[
        local.floats,
        {
          paddingLeft: insets.left + GUTTER,
          paddingRight: insets.right + GUTTER,
          paddingBottom: insets.bottom + 12,
        },
      ]}
    >
      <View style={[styles.column, local.stack]} pointerEvents="box-none">
        {canHide && (
          <View style={local.shadow}>
            <RoundButton
              ground="float"
              icon={icons.hideKeyboard}
              label={t("note.hideKeyboard")}
              onPress={() => Keyboard.dismiss()}
            />
          </View>
        )}
        {removed && (
          <View style={[local.undo, local.shadow, { backgroundColor: colors.text }]}>
            <Txt color="page" lines={1} style={styles.grow}>
              {text}
            </Txt>
            <Pressable
              onPress={restoreBlock}
              accessibilityRole="button"
              style={({ pressed }) => [local.back, pressed && styles.pressed]}
            >
              <Txt kind="headline" color="page">
                {t("note.undo")}
              </Txt>
            </Pressable>
          </View>
        )}
      </View>
    </KeyboardStickyView>
  );
}

const local = StyleSheet.create({
  floats: { position: "absolute", left: 0, right: 0, bottom: 0 },
  stack: { alignItems: "flex-end", gap: 10 },
  undo: {
    alignSelf: "stretch",
    minHeight: 52,
    borderRadius: 26,
    paddingLeft: 18,
    paddingRight: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  back: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center" },
  shadow: {
    borderRadius: 26,
    elevation: 6,
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
});
