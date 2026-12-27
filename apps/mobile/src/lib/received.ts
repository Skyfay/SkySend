/**
 * The downloads. They lie decrypted in the cache of the app until someone deletes them. The
 * cache never goes into a backup, so nothing decrypted leaves the device, but the system may
 * clear it when the device runs out of space.
 */
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { sanitizeFilename, uniqueNames } from "@skysend/transfer";
import { CancelledError } from "./bytes";
import { dropFrames } from "./preview";
import { createStore } from "./store";
import { lastPart, listZip, readItem, type ZipSource } from "./unzip";

export interface ReceivedFile {
  /** The address of the file, which no other one has. */
  id: string;
  file: File;
  name: string;
  size: number;
}

/** What came with one link. */
export interface Received {
  /** The time of the download, which names its folder. */
  id: string;
  files: ReceivedFile[];
  size: number;
}

const root = () => new Directory(Paths.cache, "received");
const folderOf = (id: string) => new Directory(root(), id);
/** The finished files have a folder of their own, so no name clashes with the parts of a download. */
const DONE = "done";

/** The last download first. */
export const received = createStore<Received[]>([]);

/** An empty folder for one download. */
export function newDownloadFolder(): Directory {
  const folder = folderOf(`${Date.now()}`);
  folder.create({ intermediates: true, idempotent: true });
  return folder;
}

function keep(folder: Directory): Received {
  const item = receivedIn(folder);
  if (!item) throw new Error("The file is gone");
  received.set([item, ...received.get()]);
  return item;
}

/** Moves a decrypted file to its final name and puts it on the list. */
export async function keepFile(folder: Directory, partial: File, name: string): Promise<Received> {
  const done = new Directory(folder, DONE);
  done.create();
  await partial.move(new File(done, name));
  return keep(folder);
}

/**
 * Unpacks a zip and puts its files on the list. `limit` is what the sender announced, so a zip
 * that would grow beyond it is refused, and the app keeps it as it is.
 */
export async function keepUnzipped(
  folder: Directory,
  zip: File,
  limit: { files: number; bytes: number },
  signal: AbortSignal,
): Promise<Received> {
  // Under this name nothing finds the files before the last one is there.
  const unpacking = new Directory(folder, "unpacking");
  const handle = zip.open(FileMode.ReadOnly);
  try {
    const source: ZipSource = {
      size: zip.size,
      read(offset, length) {
        handle.offset = offset;
        return handle.readBytes(length);
      },
    };
    const items = await listZip(source);
    const total = items.reduce((sum, { size }) => sum + size, 0);
    if (items.length === 0 || items.length > limit.files || total > limit.bytes) {
      throw new Error("The zip holds something else than was announced");
    }
    const names = uniqueNames(items.map(({ name }) => sanitizeFilename(lastPart(name))));
    unpacking.create();
    for (const [i, item] of items.entries()) {
      const target = new File(unpacking, names[i]!);
      target.create();
      const out = target.open(FileMode.WriteOnly);
      try {
        for await (const bytes of readItem(source, item)) {
          if (signal.aborted) throw new CancelledError();
          await out.writeBytes(bytes);
        }
      } finally {
        out.close();
      }
    }
  } catch (err) {
    if (unpacking.exists) unpacking.delete();
    throw err;
  } finally {
    handle.close();
  }
  zip.delete();
  unpacking.rename(DONE);
  return keep(folder);
}

function receivedIn(folder: Directory): Received | null {
  const done = new Directory(folder, DONE);
  if (!done.exists || !(Number(folder.name) > 0)) return null;
  const files = done
    .list()
    .filter((entry) => entry instanceof File)
    .map((file) => ({ id: file.uri, file, name: decodedName(file), size: file.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (files.length === 0) return null;
  return { id: folder.name, files, size: files.reduce((sum, { size }) => sum + size, 0) };
}

/** The name as the sender gave it. The one of a path can come percent-encoded. */
function decodedName(file: File): string {
  try {
    return decodeURIComponent(file.uri.split("/").pop()!);
  } catch {
    return file.name;
  }
}

/** Finds the downloads of earlier runs, and deletes what was never finished. */
export function loadReceived(): void {
  const items: Received[] = [];
  try {
    for (const folder of root().exists ? root().list() : []) {
      const item = folder instanceof Directory ? receivedIn(folder) : null;
      if (item) items.push(item);
      else folder.delete();
    }
  } catch {
    // The system clears the cache as well.
  }
  received.set(items.sort((a, b) => Number(b.id) - Number(a.id)));
}

/** Deletes files by their id, and a download with its last one. */
export function deleteReceived(ids: ReadonlySet<string>): void {
  dropFrames(ids);
  const remove = (entry: File | Directory) => {
    try {
      entry.delete();
    } catch {
      // It is gone already.
    }
  };
  received.set(
    received.get().flatMap((item) => {
      const files = item.files.filter(({ id }) => !ids.has(id));
      if (files.length === 0) {
        remove(folderOf(item.id));
        return [];
      }
      for (const { id, file } of item.files) if (ids.has(id)) remove(file);
      return [{ ...item, files, size: files.reduce((sum, { size }) => sum + size, 0) }];
    }),
  );
}
