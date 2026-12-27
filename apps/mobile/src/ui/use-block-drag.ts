/** Moving a block to another place in the list of them. */
import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { placeDraft } from "@/lib/notes";

export interface Drag {
  id: number;
  /** Where the block would land. */
  to: number;
}

/** How long a dropped block takes from the finger to its place, at most half a row away. */
const SETTLE_MS = 120;

export function useBlockDrag(rowHeight: number) {
  /** The block that floats above the list, in the hand or on its last bit of the way. */
  const [drag, setDrag] = useState<Drag | null>(null);
  /** How often each block was dropped. */
  const [drops, setDrops] = useState<Readonly<Record<number, number>>>({});
  /** The upper edge of the floating row, within the list. */
  const top = useSharedValue(0);
  const live = useRef<{ drag: Drag; from: number } | null>(null);

  /** The row in the list takes over, unless the next block is in the hand already. */
  const settled = () => {
    if (!live.current) setDrag(null);
  };

  return {
    drag,
    top,
    /**
     * A dropped row is a new one to React. The old one still lies where the drag began, and
     * would travel the way the finger just went.
     */
    keyOf: (id: number) => `${id}:${drops[id] ?? 0}`,
    start(id: number) {
      const from = noteDrafts.get().findIndex((draft) => draft.id === id);
      if (from < 0) return;
      live.current = { drag: { id, to: from }, from };
      top.set(from * rowHeight);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setDrag(live.current.drag);
    },
    /** How far the finger went since it took the block. */
    follow(distance: number) {
      const now = live.current;
      if (!now) return;
      const last = (noteDrafts.get().length - 1) * rowHeight;
      const at = Math.max(0, Math.min(now.from * rowHeight + distance, last));
      top.set(at);
      const to = Math.round(at / rowHeight);
      if (to === now.drag.to) return;
      void Haptics.selectionAsync();
      now.drag = { ...now.drag, to };
      setDrag(now.drag);
    },
    /** Lets go of the block, which stays at its new place or goes back to the old one. */
    drop(canceled: boolean) {
      const now = live.current;
      if (!now) return;
      live.current = null;
      const { id } = now.drag;
      const to = canceled ? now.from : now.drag.to;
      if (to !== now.from) {
        setDrops((old) => ({ ...old, [id]: (old[id] ?? 0) + 1 }));
        editDrafts((drafts) => placeDraft(drafts, id, to));
      }
      setDrag({ id, to });
      top.set(
        withTiming(to * rowHeight, { duration: SETTLE_MS }, () => {
          scheduleOnRN(settled);
        }),
      );
    },
  };
}

export type BlockDrag = ReturnType<typeof useBlockDrag>;
