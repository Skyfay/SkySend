import type { SourceFile } from "@skysend/transfer";
import { isSafari } from "./utils";

/** Bytes read from a file at once. */
export const SLICE_SIZE = 4 * 1024 * 1024;

/**
 * A picked file for the upload, read in slices in Safari and every browser on iOS.
 *
 * `File.stream()` in WebKit has no backpressure. It reads the whole file at once and queues what
 * the upload has not taken yet, so a file of 2.4 GB took more than 4 GB of memory, and Safari on
 * an iPhone reloaded the page a second into the upload. The other browsers read as the upload
 * goes, and Chromium does so faster than in slices, so they keep the stream of the file.
 */
export function fileSource(file: Blob): SourceFile {
  return { size: file.size, stream: () => (isSafari() ? sliceStream(file) : file.stream()) };
}

/** Reads a slice once it is due, and the next one ahead, so the upload does not wait for the disk. */
function sliceStream(file: Blob): ReadableStream<Uint8Array> {
  let offset = 0;
  let ahead: Promise<ArrayBuffer> | null = null;

  const readNext = (): Promise<ArrayBuffer> | null => {
    if (offset >= file.size) return null;
    const slice = file.slice(offset, offset + SLICE_SIZE);
    offset += slice.size;
    const read = slice.arrayBuffer();
    // The pull that takes this slice reports the error. Until then it is not an unhandled one.
    read.catch(() => {});
    return read;
  };

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const current = ahead ?? readNext();
        if (!current) {
          controller.close();
          return;
        }
        ahead = readNext();
        controller.enqueue(new Uint8Array(await current));
      },
      cancel() {
        offset = file.size;
        ahead = null;
      },
    },
    // Nothing is read before the upload asks, the slice ahead is the only buffer.
    { highWaterMark: 0 },
  );
}
