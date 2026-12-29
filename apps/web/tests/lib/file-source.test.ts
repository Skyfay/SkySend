import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileSource, SLICE_SIZE } from "../../src/lib/file-source";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36";

/** A blob that counts the slices read from it, and fails the ones from `failFrom` on. */
function countedBlob(size: number, failFrom = Infinity) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1000) bytes[i] = (i / 1000) % 251;
  const blob = new Blob([bytes]);
  const reads: number[] = [];
  const slice = blob.slice.bind(blob);
  blob.slice = (start = 0, end) => {
    const part = slice(start, end);
    const arrayBuffer = part.arrayBuffer.bind(part);
    part.arrayBuffer = () => {
      reads.push(start);
      return start >= failFrom ? Promise.reject(new Error("NotReadable")) : arrayBuffer();
    };
    return part;
  };
  blob.stream = () => {
    throw new Error("The stream of the file has no backpressure in WebKit");
  };
  return { blob, bytes, reads };
}

afterEach(() => vi.unstubAllGlobals());

describe("fileSource outside Safari", () => {
  it("hands out the stream of the file itself", () => {
    vi.stubGlobal("navigator", { userAgent: CHROME });
    const blob = new Blob(["hello"]);
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>();
    blob.stream = () => stream;
    expect(fileSource(blob).stream()).toBe(stream);
  });
});

describe("fileSource in Safari", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { userAgent: IPHONE });
  });

  it("returns every byte of a file that is no multiple of the slice size", async () => {
    const { blob, bytes } = countedBlob(SLICE_SIZE * 2 + 123);
    const source = fileSource(blob);
    expect(source.size).toBe(bytes.length);
    const read = new Uint8Array(await new Response(source.stream()).arrayBuffer());
    expect(Buffer.compare(read, bytes)).toBe(0);
  });

  it("closes at once for an empty file", async () => {
    const reader = fileSource(new Blob([])).stream().getReader();
    expect((await reader.read()).done).toBe(true);
  });

  it("reads nothing before the upload asks and then one slice ahead", async () => {
    const { blob, reads } = countedBlob(SLICE_SIZE * 5);
    const reader = fileSource(blob).stream().getReader();
    await new Promise((r) => setTimeout(r, 10));
    expect(reads).toEqual([]);
    await reader.read();
    await new Promise((r) => setTimeout(r, 10));
    expect(reads).toEqual([0, SLICE_SIZE]);
    await reader.cancel();
    expect(reads).toHaveLength(2);
  });

  it("fails the upload when the file cannot be read any more", async () => {
    const { blob } = countedBlob(SLICE_SIZE * 3, SLICE_SIZE);
    const reader = fileSource(blob).stream().getReader();
    expect((await reader.read()).value).toHaveLength(SLICE_SIZE);
    // The slice read ahead has failed by now, and only the next read may report it.
    await new Promise((r) => setTimeout(r, 10));
    await expect(reader.read()).rejects.toThrow("NotReadable");
  });
});
