import { useLocalSearchParams } from "expo-router";
import type { NoteBlockType } from "@skysend/note-format";
import type { DraftBlock } from "@web/note-editor";
import { editDrafts, noteDrafts, removeBlock } from "@/lib/outgoing";
import { useStore } from "@/lib/store";

type Draft<T extends NoteBlockType> = Extract<DraftBlock, { type: T }>;

/** Changes a block as it is then, since a key may be done long after it was asked for. */
export function editBlock<T extends NoteBlockType>(
  id: number,
  type: T,
  change: (block: Draft<T>) => Draft<T>,
): void {
  const fits = (draft: DraftBlock): draft is Draft<T> => draft.id === id && draft.type === type;
  editDrafts((drafts) => drafts.map((draft) => (fits(draft) ? change(draft) : draft)));
}

/** The block a sheet is for. The route names it by its number and holds nothing of the note. */
export function useDraft<T extends NoteBlockType>(type: T) {
  const id = Number(useLocalSearchParams<{ block: string }>().block);
  const draft = useStore(noteDrafts).find(
    (known): known is Draft<T> => known.id === id && known.type === type,
  );
  return {
    draft,
    edit: (change: (block: Draft<T>) => Draft<T>) => editBlock(id, type, change),
    remove: () => removeBlock(id),
  };
}
