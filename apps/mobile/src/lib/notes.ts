/** What the note builder and the note view need besides the format itself. */
import type { Root, RootContent } from "mdast";
import { MAX_BLOCKS, padNote, serializeNote } from "@skysend/note-format";
import type {
  CodeBlock,
  NoteBlock,
  PasswordBlock,
  PasswordEntry,
  ReadBlock,
  SshKeyBlock,
  TextBlock,
} from "@skysend/note-format";
import { blocksToSend } from "@web/note-editor";
import type { TemplateKey } from "./note-templates";

export const KEY_PARTS = ["publicKey", "privateKey", "passphrase"] as const;
export type KeyPart = (typeof KEY_PARTS)[number];

/** A field while it is written. The example stands in it until someone types. */
export type DraftEntry = PasswordEntry & { example?: string };

/**
 * A block as it is written. What only the editor knows, like the template it came from, never
 * goes out, since the format has no place for it and `blocksToSend` builds every block anew.
 */
export type NewBlock =
  | TextBlock
  | CodeBlock
  | (Omit<PasswordBlock, "entries"> & { entries: DraftEntry[]; template?: TemplateKey })
  | (SshKeyBlock & {
      /** Made on this device, so its parts belong together and nobody types in them. */
      made?: boolean;
      /** Parts that are kept here but do not go into the note. */
      leftOut?: readonly KeyPart[];
    });

/** With an id the editor keys it by. */
export type NoteDraft = NewBlock & { id: number };

const highestId = (drafts: readonly NoteDraft[]) =>
  drafts.reduce((max, draft) => Math.max(max, draft.id), 0);

/** The drafts with a new block at the end, keyed one above the highest key. */
export function addDraft(drafts: readonly NoteDraft[], block: NewBlock): NoteDraft[] {
  if (drafts.length >= MAX_BLOCKS) return [...drafts];
  return [...drafts, { ...block, id: highestId(drafts) + 1 }];
}

/** Whether nobody has written anything into a text yet. */
export const isBlank = (draft: NoteDraft): boolean =>
  draft.type === "text" && draft.text === "" && !draft.label;

/** Whether nothing is there yet but the empty text a note starts with. */
export const isFresh = (drafts: readonly NoteDraft[]): boolean =>
  drafts.length === 0 || (drafts.length === 1 && isBlank(drafts[0]!));

/** A block that was deleted, and where it was. */
export interface Removed {
  draft: NoteDraft;
  index: number;
}

/** The drafts with a deleted block back at its place, or as close to it as there still is. */
export function restoreDraft(drafts: readonly NoteDraft[], { draft, index }: Removed): NoteDraft[] {
  if (isFresh(drafts)) return [draft];
  if (drafts.length >= MAX_BLOCKS) return [...drafts];
  // Its number may have gone to a block that was added since.
  const taken = drafts.some(({ id }) => id === draft.id);
  const next = [...drafts];
  next.splice(index, 0, taken ? { ...draft, id: highestId(drafts) + 1 } : draft);
  return next;
}

/** The blocks that go into the note, without the parts of a key that stay here. */
export const outgoing = (drafts: readonly NoteDraft[]): NoteBlock[] =>
  blocksToSend(
    drafts.map((draft) =>
      draft.type === "sshkey" && draft.leftOut
        ? { ...draft, ...Object.fromEntries(draft.leftOut.map((part) => [part, ""])) }
        : draft,
    ),
  );

/** The drafts with one of them at another place, counted in the list it ends up in. */
export function placeDraft(drafts: readonly NoteDraft[], id: number, index: number): NoteDraft[] {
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
  drafts: readonly NoteDraft[],
  maxSize: number,
): { blocks: NoteBlock[]; bytes: number; tooLarge: boolean; padded: number; stored: number } {
  const blocks = outgoing(drafts);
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

/** How much of a long code shows until someone asks for the rest. */
export const CODE_LINES = 9;
/** A single line can be long as well. */
const CODE_START = 1000;

/** The start of a long code and how many lines it has, null for one that shows as a whole. */
export function startOfCode(code: string): { start: string; lines: number } | null {
  const lines = code.split("\n");
  if (lines.length <= CODE_LINES && code.length <= CODE_START) return null;
  return {
    start: lines.slice(0, CODE_LINES).join("\n").slice(0, CODE_START),
    lines: lines.length,
  };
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
