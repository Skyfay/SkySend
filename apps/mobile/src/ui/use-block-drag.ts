/** Holding a block and moving it. While it moves, every block is one short row. */
import * as Haptics from "expo-haptics";
import { useRef, useState, type ComponentRef, type RefObject } from "react";
import { Keyboard, type View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { placeDraft } from "@/lib/notes";

/** The space above the first row. */
export const DRAG_TOP = 12;
const ROW = 80;
/** Less than this is a hand that was not quite still. */
const MOVED = 12;

export interface Drag {
  id: number;
  /** Where the block would land. */
  to: number;
  rowHeight: number;
}

export function useBlockDrag(
  area: RefObject<ComponentRef<typeof View> | null>,
  onMenu: (id: number) => void,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The upper edge of the row under the finger, within the area. */
  const top = useSharedValue(0);
  const live = useRef<{ drag: Drag; startY: number; areaY: number; moved: boolean } | null>(null);

  const follow = (y: number) => {
    const now = live.current;
    if (!now) return;
    const { rowHeight } = now.drag;
    const last = noteDrafts.get().length - 1;
    const at = y - now.areaY - rowHeight / 2;
    top.set(Math.max(0, Math.min(at, DRAG_TOP + (last + 0.3) * rowHeight)));
    if (!now.moved && Math.abs(y - now.startY) < MOVED) return;
    now.moved = true;
    const to = Math.max(0, Math.min(Math.round((at - DRAG_TOP) / rowHeight), last));
    if (to === now.drag.to) return;
    void Haptics.selectionAsync();
    now.drag = { ...now.drag, to };
    setDrag(now.drag);
  };

  return {
    drag,
    top,
    start(id: number, y: number) {
      const drafts = noteDrafts.get();
      area.current?.measureInWindow((_x, areaY, _width, height) => {
        const rowHeight = Math.min(ROW, (height - 2 * DRAG_TOP) / drafts.length);
        const to = drafts.findIndex((draft) => draft.id === id);
        live.current = { drag: { id, to, rowHeight }, startY: y, areaY, moved: false };
        Keyboard.dismiss();
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setDrag(live.current.drag);
        follow(y);
      });
    },
    follow,
    /** Puts the block down. Held without moving, it opens its menu. */
    drop() {
      const now = live.current;
      if (!now) return;
      if (now.moved) editDrafts((drafts) => placeDraft(drafts, now.drag.id, now.drag.to));
      else onMenu(now.drag.id);
    },
    end() {
      live.current = null;
      setDrag(null);
    },
  };
}

export type BlockDrag = ReturnType<typeof useBlockDrag>;
