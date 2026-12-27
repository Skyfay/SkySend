/** What the note builder and the note view need besides the format itself. */
import { MAX_BLOCKS, padNote, serializeNote } from "@skysend/note-format";
import type { NoteBlock, NoteBlockType, ReadBlock } from "@skysend/note-format";
import { blocksToSend, emptyBlock, type DraftBlock } from "@web/note-editor";

/** The drafts with a new block at the end, keyed one above the highest key. */
export function addDraft(drafts: readonly DraftBlock[], type: NoteBlockType): DraftBlock[] {
  if (drafts.length >= MAX_BLOCKS) return [...drafts];
  const id = drafts.reduce((max, draft) => Math.max(max, draft.id), 0) + 1;
  return [...drafts, { ...emptyBlock(type), id }];
}

/** The drafts with one of them moved up (-1) or down (1). */
export function moveDraft(drafts: readonly DraftBlock[], id: number, delta: -1 | 1): DraftBlock[] {
  const next = [...drafts];
  const from = next.findIndex((draft) => draft.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** The drafts with one of them at another place, counted in the list it ends up in. */
export function placeDraft(drafts: readonly DraftBlock[], id: number, index: number): DraftBlock[] {
  const moved = drafts.find((draft) => draft.id === id);
  if (!moved) return [...drafts];
  const next = drafts.filter((draft) => draft !== moved);
  next.splice(index, 0, moved);
  return next;
}

/** The blocks that go out, and whether the note they make fits. */
export function measureNote(
  drafts: readonly DraftBlock[],
  maxSize: number,
): { blocks: NoteBlock[]; bytes: number; tooLarge: boolean } {
  const blocks = blocksToSend(drafts);
  if (blocks.length === 0) return { blocks, bytes: 0, tooLarge: false };
  const document = serializeNote(blocks);
  const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength;
  // The server measures the padded note.
  return { blocks, bytes: bytesOf(document), tooLarge: bytesOf(padNote(document)) > maxSize };
}

/**
 * Crafted Markdown takes quadratic time to parse, and Hermes has no JIT. So the limits are half
 * of the ones in the web app. A longer text shows as it was written.
 */
const MAX_MARKDOWN_LENGTH = 8 * 1024;
const MARKDOWN_BUDGET = 16 * 1024;

/** Which blocks of a note are shown as Markdown. */
export function markdownBlocks(blocks: readonly ReadBlock[]): boolean[] {
  let budget = MARKDOWN_BUDGET;
  return blocks.map((block) => {
    if (block.type !== "text" || block.format !== "markdown") return false;
    if (block.text.length > MAX_MARKDOWN_LENGTH || block.text.length > budget) return false;
    budget -= block.text.length;
    return true;
  });
}

/** The address of a link in a note, null for one that must not open. */
export function safeUrl(address: string): string | null {
  try {
    const url = new URL(address);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
