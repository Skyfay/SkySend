/** The blocks of a note as short rows, to move them by their grip or to delete them. */
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { LinearTransition, useAnimatedStyle } from "react-native-reanimated";
import type { DraftBlock } from "@web/note-editor";
import { noteDrafts, removeBlock } from "@/lib/outgoing";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, styles, Txt } from "./index";
import { iconOf, useBlockText } from "./note-types";
import { useColors } from "./theme";
import { useBlockDrag, type BlockDrag } from "./use-block-drag";

const ROW = 68;

export function NoteOrder() {
  const { t } = useTranslation();
  const colors = useColors();
  const drafts = useStore(noteDrafts);
  const drag = useBlockDrag(ROW);
  const { drag: now, top } = drag;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: top.get() }] }));
  const held = drafts.find((draft) => draft.id === now?.id);
  return (
    <>
      <View>
        <View style={[local.list, { backgroundColor: colors.card }]}>
          {drafts.map((draft, i) => {
            // The others make room for the held one, which stays where its gesture began.
            const from = drafts.indexOf(held ?? draft);
            const to = now?.to ?? i;
            const shift =
              !held || draft === held ? 0 : i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
            return (
              <Animated.View
                key={draft.id}
                layout={LinearTransition.duration(140)}
                style={[local.slot, { top: shift * ROW }, draft === held && local.away]}
              >
                <OrderRow block={draft} drag={drag} />
              </Animated.View>
            );
          })}
        </View>
        {held && (
          <Animated.View
            pointerEvents="none"
            style={[local.slot, local.lifted, { backgroundColor: colors.control }, lifted]}
          >
            <RowBody block={held} />
          </Animated.View>
        )}
      </View>
      <Hint>{t("note.orderHint")}</Hint>
    </>
  );
}

function OrderRow({ block, drag }: { block: DraftBlock; drag: BlockDrag }) {
  const { t } = useTranslation();
  const colors = useColors();
  const swipe = useRef<SwipeableMethods>(null);
  const [open, setOpen] = useState(false);
  const { titleOf } = useBlockText();
  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetY: [-4, 4],
    onActivate: () => drag.start(block.id),
    onUpdate: ({ translationY }) => drag.follow(translationY),
    onDeactivate: ({ canceled }) => {
      if (!canceled) drag.drop();
    },
    onFinalize: () => drag.end(),
  });
  return (
    <Swipeable
      ref={swipe}
      friction={2}
      overshootRight={false}
      onSwipeableWillOpen={() => setOpen(true)}
      onSwipeableWillClose={() => setOpen(false)}
      renderRightActions={() => (
        <Pressable
          onPress={() => removeBlock(block.id)}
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
        <Pressable
          onPress={() => (open ? swipe.current?.close() : swipe.current?.openRight())}
          accessibilityRole="button"
          accessibilityLabel={t("send.remove", { name: titleOf(block) })}
          hitSlop={12}
        >
          <View style={[local.minus, { backgroundColor: colors.danger }]}>
            <Icon name={icons.minus} size={15} color={colors.page} />
          </View>
        </Pressable>
        <RowBody block={block} />
        <GestureDetector gesture={pan}>
          <View style={styles.iconButton} collapsable={false}>
            <Icon name={icons.grip} size={22} color={colors.muted} />
          </View>
        </GestureDetector>
      </View>
    </Swipeable>
  );
}

function RowBody({ block }: { block: DraftBlock }) {
  const colors = useColors();
  const { titleOf, typeOf } = useBlockText();
  return (
    <View style={local.body}>
      <Icon name={iconOf(block.type)} size={22} color={colors.text} />
      <View style={styles.grow}>
        <Txt lines={1}>{titleOf(block)}</Txt>
        {typeOf(block) !== titleOf(block) && (
          <Txt kind="label" color="muted" lines={1}>
            {typeOf(block)}
          </Txt>
        )}
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  list: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  slot: { height: ROW },
  away: { opacity: 0 },
  lifted: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingLeft: 54,
    justifyContent: "center",
    elevation: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.3,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  row: {
    height: ROW,
    paddingLeft: 14,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  body: { flex: 1, flexDirection: "row", alignItems: "center", gap: 14 },
  minus: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  delete: { width: 110, alignItems: "center", justifyContent: "center" },
});
