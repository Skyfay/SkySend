/** Moving a block to another place in the list of them. */
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { placeDraft } from "@/lib/notes";
import type { Scroller } from "./use-scroller";

export interface Drag {
  id: number;
  /** Where the block would land. */
  to: number;
}

/** How long a dropped block takes from the finger to its place, at most half a row away. */
const SETTLE_MS = 120;

/** So close to the upper or lower edge the list goes on by itself, by so much at a time. */
const EDGE = 72;
const STEP = 9;
const STEP_MS = 16;

/** `onSettled` hears of a block once it lies at its place. */
export function useBlockDrag(rowHeight: number, scroller: Scroller, onSettled?: () => void) {
  /** The block that floats above the list, in the hand or on its last bit of the way. */
  const [drag, setDrag] = useState<Drag | null>(null);
  /** How often each block was dropped. */
  const [drops, setDrops] = useState<Readonly<Record<number, number>>>({});
  /** The upper edge of the floating row, within the list. */
  const top = useSharedValue(0);
  const live = useRef<{
    drag: Drag;
    from: number;
    /** Where the finger took the block, where it is now, and how far the list was then. */
    began: number;
    finger: number;
    scrolled: number;
  } | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(ticker.current), []);

  /** The row in the list takes over, unless the next block is in the hand already. */
  const settled = () => {
    if (live.current) return;
    setDrag(null);
    onSettled?.();
  };

  const place = () => {
    const now = live.current;
    if (!now) return;
    const last = (noteDrafts.get().length - 1) * rowHeight;
    const distance = now.finger - now.began + scroller.y - now.scrolled;
    const at = Math.max(0, Math.min(now.from * rowHeight + distance, last));
    top.set(at);
    const to = Math.round(at / rowHeight);
    if (to === now.drag.to) return;
    void Haptics.selectionAsync();
    now.drag = { ...now.drag, to };
    setDrag(now.drag);
  };

  const scrollAtEdge = () => {
    const now = live.current;
    // Only once the finger moved, so nothing runs off with a block that was just taken.
    if (!now || Math.abs(now.finger - now.began) < rowHeight / 4) return;
    const up = now.finger < scroller.top + EDGE;
    const down = now.finger > scroller.top + scroller.height - EDGE;
    const next = Math.min(scroller.last, Math.max(0, scroller.y + (up ? -STEP : down ? STEP : 0)));
    if (next === scroller.y) return;
    scroller.to(next);
    place();
  };

  return {
    drag,
    top,
    /**
     * A dropped row is a new one to React. The old one still lies where the drag began, and
     * would travel the way the finger just went.
     */
    keyOf: (id: number) => `${id}:${drops[id] ?? 0}`,
    /** `finger` is its height in the window, here and in `follow`. */
    start(id: number, finger: number) {
      const from = noteDrafts.get().findIndex((draft) => draft.id === id);
      if (from < 0) return;
      const taken = { id, to: from };
      live.current = { drag: taken, from, began: finger, finger, scrolled: scroller.y };
      top.set(from * rowHeight);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setDrag(taken);
      clearInterval(ticker.current);
      ticker.current = setInterval(scrollAtEdge, STEP_MS);
    },
    /** The list was scrolled to where the finger is, which moves nothing in the hand. */
    scrolledTo(y: number) {
      if (live.current) live.current.scrolled = y;
    },
    follow(finger: number) {
      if (!live.current) return;
      live.current.finger = finger;
      place();
    },
    /** Lets go of the block, which stays at its new place or goes back to the old one. */
    drop(canceled: boolean) {
      clearInterval(ticker.current);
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

/** Takes a block with the finger, at once or after it was held for a moment. */
export function useDragGesture(
  drag: Pick<BlockDrag, "start" | "follow" | "drop">,
  id: number,
  { afterMs, enabled = true }: { afterMs: number; enabled?: boolean },
) {
  // The plugin of the worklets reads this object, so nothing can be spread into it.
  return usePanGesture({
    runOnJS: true,
    enabled,
    activeOffsetY: afterMs === 0 ? [-4, 4] : undefined,
    activateAfterLongPress: afterMs === 0 ? undefined : afterMs,
    onActivate: ({ absoluteY }) => drag.start(id, absoluteY),
    onUpdate: ({ absoluteY }) => drag.follow(absoluteY),
    onDeactivate: ({ canceled }) => drag.drop(canceled),
  });
}
