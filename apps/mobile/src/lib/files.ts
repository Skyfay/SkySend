import { File, FileMode, Paths, Directory } from "expo-file-system";
import type { SourceFile } from "@skysend/transfer";

/** Bytes per read. Large enough that the crossings into native code do not show. */
const READ_SIZE = 1024 * 1024;

/** A picked file, as the lists show it and the upload reads it. */
export interface PickedFile extends SourceFile {
  uri: string;
  name: string;
  image: boolean;
}

/** The bytes of a file, read from disk piece by piece as the reader asks for them. */
export function streamFile(file: File): ReadableStream<Uint8Array> {
  const handle = file.open(FileMode.ReadOnly);
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const bytes = await handle.readBytes(READ_SIZE);
          if (bytes.byteLength > 0) {
            controller.enqueue(bytes);
            return;
          }
        } catch (err) {
          handle.close();
          throw err;
        }
        handle.close();
        controller.close();
      },
      cancel() {
        handle.close();
      },
    },
    { highWaterMark: 1 },
  );
}

export function pickedFile(uri: string, name: string, image: boolean): PickedFile {
  const file = new File(uri);
  return { uri, name, image, size: file.size, stream: () => streamFile(file) };
}

/**
 * Deletes the copies the pickers made of these files. The originals are elsewhere and stay, and
 * a file outside the cache is none of ours.
 */
export function discardPicked(files: readonly PickedFile[]): void {
  for (const { uri } of files) {
    if (!uri.startsWith(Paths.cache.uri)) continue;
    try {
      new File(uri).delete();
    } catch {
      // It is gone already.
    }
  }
}

const root = () => new Directory(Paths.cache, "received");

/** An empty folder in the cache for one download. */
export function newDownloadFolder(): Directory {
  const folder = new Directory(root(), `${Date.now()}`);
  folder.create({ intermediates: true, idempotent: true });
  return folder;
}

/**
 * Deletes what earlier downloads left in the cache. A decrypted file stays there only so the
 * person can open or save it.
 */
export function clearDownloads(): void {
  deleteFolder(root());
}

/** Deletes every plaintext an earlier run left in the cache, for the start of the app. */
export function clearLeftovers(): void {
  clearDownloads();
  for (const picker of ["DocumentPicker", "ImagePicker"]) {
    deleteFolder(new Directory(Paths.cache, picker));
  }
}

function deleteFolder(folder: Directory): void {
  try {
    if (folder.exists) folder.delete();
  } catch {
    // The system clears the cache as well.
  }
}

/** Writes a stream to a file, waiting for the disk, and reports the bytes written so far. */
export async function writeStream(
  stream: ReadableStream<Uint8Array>,
  target: File,
  onBytes: (written: number) => void,
): Promise<void> {
  target.create({ overwrite: true });
  const handle = target.open(FileMode.WriteOnly);
  const reader = stream.getReader();
  let written = 0;
  // The records come in 64 KiB each. Joined into larger writes they cost far fewer crossings.
  let buffer = new Uint8Array(READ_SIZE);
  let filled = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      let offset = 0;
      while (offset < value.byteLength) {
        const take = Math.min(READ_SIZE - filled, value.byteLength - offset);
        buffer.set(value.subarray(offset, offset + take), filled);
        filled += take;
        offset += take;
        if (filled === READ_SIZE) {
          await handle.writeBytes(buffer);
          written += filled;
          onBytes(written);
          buffer = new Uint8Array(READ_SIZE);
          filled = 0;
        }
      }
    }
    if (filled > 0) {
      await handle.writeBytes(buffer.slice(0, filled));
      onBytes(written + filled);
    }
  } catch (err) {
    void reader.cancel(err).catch(() => {});
    throw err;
  } finally {
    handle.close();
  }
}
