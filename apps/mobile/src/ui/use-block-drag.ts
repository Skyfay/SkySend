/** Moving a block to another place in the list of them. */
import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import { useSharedValue } from "react-native-reanimated";
import { editDrafts, noteDrafts } from "@/lib/outgoing";
import { placeDraft } from "@/lib/notes";

export interface Drag {
  id: number;
  /** Where the block would land. */
  to: number;
}

export function useBlockDrag(rowHeight: number) {
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The upper edge of the row under the finger, within the list. */
  const top = useSharedValue(0);
  const live = useRef<{ drag: Drag; from: number } | null>(null);

  return {
    drag,
    top,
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
    drop() {
      const now = live.current;
      if (now) editDrafts((drafts) => placeDraft(drafts, now.drag.id, now.drag.to));
    },
    end() {
      live.current = null;
      setDrag(null);
    },
  };
}

export type BlockDrag = ReturnType<typeof useBlockDrag>;
