/**
 * The files that were downloaded and wait for a place to be saved at. They lie decrypted in the
 * cache, so each one stays there only until it is saved or deleted, and for a day at most.
 */
import { Directory, File, Paths } from "expo-file-system";
import { createStore } from "./store";

export interface ReceivedFile {
  /** The time of the download, which names its folder. */
  id: string;
  file: File;
  name: string;
  size: number;
  /** When the app deletes it. */
  until: number;
}

const KEEP_MS = 24 * 60 * 60 * 1000;
const root = () => new Directory(Paths.cache, "received");
const folderOf = (id: string) => new Directory(root(), id);
/** The finished file has a folder of its own, so no name can clash with the parts of a download. */
const DONE = "done";

export const received = createStore<ReceivedFile[]>([]);

/** An empty folder for one download. */
export function newDownloadFolder(): Directory {
  const folder = folderOf(`${Date.now()}`);
  folder.create({ intermediates: true, idempotent: true });
  return folder;
}

/** Moves a decrypted file to its final name and puts it on the list. */
export async function keepReceived(
  folder: Directory,
  partial: File,
  name: string,
): Promise<ReceivedFile> {
  const done = new Directory(folder, DONE);
  done.create();
  await partial.move(new File(done, name));
  const item = itemOf(folder);
  if (!item) throw new Error("The file is gone");
  received.set([item, ...received.get()]);
  return item;
}

function itemOf(folder: Directory): ReceivedFile | null {
  const done = new Directory(folder, DONE);
  const file = done.exists ? done.list().find((entry) => entry instanceof File) : undefined;
  const until = Number(folder.name) + KEEP_MS;
  if (!file || !(until > Date.now())) return null;
  return { id: folder.name, file, name: decodedName(file), size: file.size, until };
}

/** The name as the sender gave it. The one of a path can come percent-encoded. */
function decodedName(file: File): string {
  try {
    return decodeURIComponent(file.uri.split("/").pop()!);
  } catch {
    return file.name;
  }
}

/** Finds the files that still wait, and deletes what is too old or was never finished. */
export function loadReceived(): void {
  const items: ReceivedFile[] = [];
  try {
    for (const folder of root().exists ? root().list() : []) {
      const item = folder instanceof Directory ? itemOf(folder) : null;
      if (item) items.push(item);
      else folder.delete();
    }
  } catch {
    // The system clears the cache as well.
  }
  received.set(items.sort((a, b) => Number(b.id) - Number(a.id)));
}

export function deleteReceived(id: string): void {
  received.set(received.get().filter((item) => item.id !== id));
  try {
    folderOf(id).delete();
  } catch {
    // It is gone already.
  }
}
