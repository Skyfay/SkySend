/** The blocks of a note as short rows, to move them. */
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { LinearTransition, useAnimatedStyle } from "react-native-reanimated";
import { placeDraft, type NoteDraft } from "@/lib/notes";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { useStore } from "@/lib/store";
import { Icon, icons, styles, Txt } from "./index";
import { KindSign } from "./note-parts";
import { choiceOf, useBlockText } from "./note-types";
import { useColors } from "./theme";
import { useDragGesture, type BlockDrag } from "./use-block-drag";

const GAP = 12;
/** From one row to the next. */
export const ORDER_ROW = 56 + GAP;

export function NoteOrder({ drag }: { drag: BlockDrag }) {
  const colors = useColors();
  const drafts = useStore(noteDrafts);
  const { drag: now, top } = drag;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: top.get() }] }));
  const held = drafts.find((draft) => draft.id === now?.id);
  return (
    <View>
      {drafts.map((draft, i) => {
        // The others make room for the held one, whose row stays where its gesture began.
        const from = drafts.indexOf(held ?? draft);
        const to = now?.to ?? i;
        const shift =
          !held || draft === held ? 0 : i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
        return (
          <Animated.View
            key={drag.keyOf(draft.id)}
            layout={LinearTransition.duration(140)}
            style={[local.slot, { top: shift * ORDER_ROW }, draft === held && local.away]}
          >
            <OrderRow block={draft} index={i} count={drafts.length} drag={drag} />
          </Animated.View>
        );
      })}
      {held && (
        <Animated.View pointerEvents="none" style={[local.slot, local.lifted, lifted]}>
          <View style={[local.row, local.shadow, { backgroundColor: colors.control }]}>
            <RowBody block={held} />
          </View>
        </Animated.View>
      )}
    </View>
  );
}

function OrderRow({
  block,
  index,
  count,
  drag,
}: {
  block: NoteDraft;
  index: number;
  count: number;
  drag: BlockDrag;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const { titleOf } = useBlockText();
  // The grip answers at once, the rest of the row after a moment, so a long list still scrolls.
  const grip = useDragGesture(drag, block.id, { afterMs: 0 });
  const row = useDragGesture(drag, block.id, { afterMs: 250 });
  /** For a screen reader, which cannot drag. */
  const move = (to: number) => {
    editDrafts((drafts) => placeDraft(drafts, block.id, to));
    AccessibilityInfo.announceForAccessibility(
      t("note.position", { name: titleOf(block), number: to + 1, total: count }),
    );
  };
  return (
    <GestureDetector gesture={row}>
      <View
        collapsable={false}
        style={[local.row, { backgroundColor: colors.card }]}
        accessible
        accessibilityLabel={t("note.position", {
          name: titleOf(block),
          number: index + 1,
          total: count,
        })}
        accessibilityActions={[
          ...(index > 0 ? [{ name: "up", label: t("note.moveUp") }] : []),
          ...(index < count - 1 ? [{ name: "down", label: t("note.moveDown") }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          move(index + (nativeEvent.actionName === "up" ? -1 : 1))
        }
      >
        <RowBody block={block} />
        <GestureDetector gesture={grip}>
          <View style={[styles.iconButton, local.grip]} collapsable={false}>
            <Icon name={icons.grip} size={22} color={colors.muted} />
          </View>
        </GestureDetector>
      </View>
    </GestureDetector>
  );
}

function RowBody({ block }: { block: NoteDraft }) {
  const { titleOf } = useBlockText();
  return (
    <>
      <KindSign choice={choiceOf(block)} />
      <Txt lines={1} style={styles.grow}>
        {titleOf(block)}
      </Txt>
    </>
  );
}

const local = StyleSheet.create({
  slot: { height: ORDER_ROW },
  away: { opacity: 0 },
  lifted: { position: "absolute", top: 0, left: 0, right: 0 },
  row: {
    height: ORDER_ROW - GAP,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingLeft: 8,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  grip: { height: ORDER_ROW - GAP },
  shadow: {
    paddingRight: 56,
    elevation: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.3,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
});
