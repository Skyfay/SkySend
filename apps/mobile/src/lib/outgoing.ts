/**
 * What is being put together to send. It lives outside the screens, so going back loses neither
 * the files nor the text. A note is only ever kept in memory.
 */
import type { ServerConfig } from "@skysend/transfer";
import { emptyBlock } from "@web/note-editor";
import { discardPicked, type PickedFile } from "./files";
import { startSend, type JobEnd } from "./job";
import { addDraft, restoreDraft, type NewBlock, type NoteDraft, type Removed } from "./notes";
import { createStore } from "./store";
import type { ShareOptions } from "./transfer";

export const pickedFiles = createStore<PickedFile[]>([]);
export const noteDrafts = createStore<NoteDraft[]>([]);
/** The block that was deleted last, for as long as it can come back. */
export const removedBlock = createStore<Removed | null>(null);

export function addPicked(files: readonly PickedFile[]): void {
  const known = new Set(pickedFiles.get().map(({ uri }) => uri));
  pickedFiles.set([...pickedFiles.get(), ...files.filter(({ uri }) => !known.has(uri))]);
}

export function removePicked(files: readonly PickedFile[]): void {
  pickedFiles.set(pickedFiles.get().filter((file) => !files.includes(file)));
  discardPicked(files);
}

/**
 * Sends the picked files. They leave the page at once, so nobody removes one while it is read, and
 * come back when it does not work, for another try.
 */
export async function sendPicked(
  server: string,
  config: ServerConfig,
  title: string,
  options: ShareOptions,
): Promise<JobEnd> {
  const files = pickedFiles.get();
  pickedFiles.set([]);
  const end = await startSend(server, config, files, title, options);
  if (end === "done") discardPicked(files);
  else pickedFiles.set([...files, ...pickedFiles.get()]);
  return end;
}

/** Adds a block at the end and returns its id, null when the note is full. */
export function addBlock(block: NewBlock = emptyBlock("text")): number | null {
  const before = noteDrafts.get();
  const next = addDraft(before, block);
  if (next.length === before.length) return null;
  noteDrafts.set(next);
  return next.at(-1)!.id;
}

/** Takes a block out. What is left without any starts again with an empty text. */
export function removeBlock(id: number): void {
  const drafts = noteDrafts.get();
  const index = drafts.findIndex((draft) => draft.id === id);
  if (index < 0) return;
  removedBlock.set({ draft: drafts[index]!, index });
  const rest = drafts.filter((draft) => draft.id !== id);
  noteDrafts.set(rest.length > 0 ? rest : [{ ...emptyBlock("text"), id: id + 1 }]);
}

export function restoreBlock(): void {
  const removed = removedBlock.get();
  if (!removed) return;
  removedBlock.set(null);
  editDrafts((drafts) => restoreDraft(drafts, removed));
}

export const editDrafts = (change: (drafts: NoteDraft[]) => NoteDraft[]) =>
  noteDrafts.set(change(noteDrafts.get()));
