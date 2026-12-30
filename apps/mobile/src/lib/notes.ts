/** What the note builder and the note view need besides the format itself. */
import type { Root, RootContent } from "mdast";
import { MAX_BLOCKS, padNote, serializeNote } from "@skysend/note-format";
import type { NoteBlock, NoteBlockType, ReadBlock } from "@skysend/note-format";
import { blocksToSend, emptyBlock, type DraftBlock } from "@web/note-editor";

/** The drafts with a new block at the end, keyed one above the highest key. */
export function addDraft(drafts: readonly DraftBlock[], type: NoteBlockType): DraftBlock[] {
  if (drafts.length >= MAX_BLOCKS) return [...drafts];
  const id = drafts.reduce((max, draft) => Math.max(max, draft.id), 0) + 1;
  return [...drafts, { ...emptyBlock(type), id }];
}

/** Whether nobody has written anything into a text yet. */
export const isBlank = (draft: DraftBlock): boolean =>
  draft.type === "text" && draft.text === "" && !draft.label;

/** The drafts with one of them at another place, counted in the list it ends up in. */
export function placeDraft(drafts: readonly DraftBlock[], id: number, index: number): DraftBlock[] {
  const moved = drafts.find((draft) => draft.id === id);
  if (!moved) return [...drafts];
  const next = drafts.filter((draft) => draft !== moved);
  next.splice(index, 0, moved);
  return next;
}

/** What the encryption adds to a note. */
const TAG_BYTES = 16;

/** The blocks that go out, whether the note they make fits, and what it takes on the server. */
export function measureNote(
  drafts: readonly DraftBlock[],
  maxSize: number,
): { blocks: NoteBlock[]; bytes: number; tooLarge: boolean; padded: number; stored: number } {
  const blocks = blocksToSend(drafts);
  if (blocks.length === 0) return { blocks, bytes: 0, tooLarge: false, padded: 0, stored: 0 };
  const document = serializeNote(blocks);
  const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength;
  // The server measures the padded note.
  const padded = bytesOf(padNote(document));
  return {
    blocks,
    bytes: bytesOf(document),
    tooLarge: padded > maxSize,
    padded,
    stored: padded + TAG_BYTES,
  };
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

/** The most cells the tables of one text show. Each cell is a view of its own. */
const MAX_CELLS = 2000;

/**
 * The tables of a text that are drawn as tables. Every row has as many cells as the header, also
 * the ones nobody wrote, so a few kilobytes can ask for millions. The others show as written.
 */
export function tablesThatFit(tree: Root): Set<RootContent> {
  const fitting = new Set<RootContent>();
  const waiting: RootContent[] = [...tree.children].reverse();
  let left = MAX_CELLS;
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    if (node.type === "table") {
      const cells = node.children.length * (node.children[0]?.children.length ?? 0);
      if (cells > left) continue;
      left -= cells;
      fitting.add(node);
    } else if ("children" in node) {
      for (let i = node.children.length - 1; i >= 0; i--) waiting.push(node.children[i]!);
    }
  }
  return fitting;
}

/** Where the operator of a server takes reports, null for an address that must not open. */
export const reportPage = (address: string | null | undefined): string | null =>
  address ? safeUrl(address) : null;

/** The address of a link in a note, null for one that must not open. */
export function safeUrl(address: string): string | null {
  try {
    const url = new URL(address);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
