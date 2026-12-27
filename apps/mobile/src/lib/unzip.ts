/**
 * Reads the files of a received zip from disk, piece by piece. It goes by the directory at the
 * end of the zip, never by what the entries say about themselves on the way.
 *
 * No CRC is checked: every byte passed AES-GCM before it got here, and Hermes has no JIT, so
 * counting it again would take longer than writing the files.
 */
import { Inflate } from "fflate";

/** A file that can be read at any place. */
export interface ZipSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipItem {
  /** The path in the zip as it was written there, so nothing to use as a path. */
  name: string;
  size: number;
  packed: number;
  deflated: boolean;
  offset: number;
}

/** The app keeps a zip as it is when it cannot or should not unpack it. */
export class UnzipError extends Error {}

const END = 22;
const LOCATOR = 20;
const MAX_COMMENT = 0xffff;
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
/** A directory is held in memory, and one of a real upload is far smaller. */
const MAX_DIRECTORY = 16 * 1024 * 1024;
const READ_SIZE = 1024 * 1024;
/** Deflate can grow a thousandfold, so it gets its input in smaller pieces. */
const INFLATE_SIZE = 64 * 1024;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function uint64(view: DataView, at: number): number {
  const value = view.getUint32(at + 4, true) * 2 ** 32 + view.getUint32(at, true);
  if (!Number.isSafeInteger(value)) throw new UnzipError("A number is out of range");
  return value;
}

async function readExactly(source: ZipSource, offset: number, length: number) {
  if (offset < 0 || offset + length > source.size) throw new UnzipError("The zip is cut off");
  const bytes = await source.read(offset, length);
  if (bytes.byteLength !== length) throw new UnzipError("The zip is cut off");
  return bytes;
}

async function findDirectory(source: ZipSource) {
  const length = Math.min(source.size, END + MAX_COMMENT + LOCATOR);
  const start = source.size - length;
  const view = viewOf(await readExactly(source, start, length));
  let end = length - END;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new UnzipError("This is no zip");
  const found = {
    count: view.getUint16(end + 10, true),
    size: view.getUint32(end + 12, true),
    offset: view.getUint32(end + 16, true),
  };
  if (found.count !== MAX16 && found.size !== MAX32 && found.offset !== MAX32) return found;
  const locator = end - LOCATOR;
  if (locator < 0 || view.getUint32(locator, true) !== 0x07064b50) return found;
  const big = viewOf(await readExactly(source, uint64(view, locator + 8), 56));
  if (big.getUint32(0, true) !== 0x06064b50) throw new UnzipError("The directory is broken");
  return { count: uint64(big, 32), size: uint64(big, 40), offset: uint64(big, 48) };
}

/** The files of a zip in their order. Folders are left out, their files name them. */
export async function listZip(source: ZipSource): Promise<ZipItem[]> {
  const directory = await findDirectory(source);
  if (directory.size > MAX_DIRECTORY) throw new UnzipError("The directory is too large");
  const bytes = await readExactly(source, directory.offset, directory.size);
  const view = viewOf(bytes);
  const items: ZipItem[] = [];
  let at = 0;
  for (let i = 0; i < directory.count; i++) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) {
      throw new UnzipError("The directory is broken");
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    let packed = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    let offset = view.getUint32(at + 42, true);
    const nameEnd = at + 46 + view.getUint16(at + 28, true);
    const extraEnd = nameEnd + view.getUint16(at + 30, true);
    const next = extraEnd + view.getUint16(at + 32, true);
    if (next > bytes.byteLength) throw new UnzipError("The directory is broken");
    const name = new TextDecoder().decode(bytes.subarray(at + 46, nameEnd));
    for (let extra = nameEnd; extra + 4 <= extraEnd;) {
      const end = extra + 4 + view.getUint16(extra + 2, true);
      if (view.getUint16(extra, true) === 0x0001 && end <= extraEnd) {
        let field = extra + 4;
        const take = (value: number) => {
          if (value !== MAX32) return value;
          if (field + 8 > end) throw new UnzipError("The directory is broken");
          field += 8;
          return uint64(view, field - 8);
        };
        size = take(size);
        packed = take(packed);
        offset = take(offset);
      }
      extra = end;
    }
    at = next;
    if (name.endsWith("/")) continue;
    if (flags & 1 || (method !== 0 && method !== 8) || (method === 0 && packed !== size)) {
      throw new UnzipError("The app cannot unpack this zip");
    }
    items.push({ name, size, packed, deflated: method === 8, offset });
  }
  return items;
}

/** The bytes of one file of a zip, never more than the directory says it has. */
export async function* readItem(source: ZipSource, item: ZipItem): AsyncGenerator<Uint8Array> {
  const header = viewOf(await readExactly(source, item.offset, 30));
  if (header.getUint32(0, true) !== 0x04034b50) throw new UnzipError("A file is not where it is");
  let at = item.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const end = at + item.packed;
  let left = item.size;
  if (!item.deflated) {
    for (; at < end; at += READ_SIZE) {
      yield await readExactly(source, at, Math.min(READ_SIZE, end - at));
    }
    return;
  }
  let pieces: Uint8Array[] = [];
  const inflate = new Inflate((piece) => {
    left -= piece.byteLength;
    if (left < 0) throw new UnzipError("A file is larger than the zip says");
    pieces.push(piece);
  });
  for (; at < end; at += INFLATE_SIZE) {
    const length = Math.min(INFLATE_SIZE, end - at);
    inflate.push(await readExactly(source, at, length), at + length >= end);
    yield* pieces;
    pieces = [];
  }
  if (left !== 0) throw new UnzipError("A file is smaller than the zip says");
}

/** The name a file of a zip gets on this device: the last part of its path. */
export const lastPart = (path: string): string => path.split(/[/\\]/).filter(Boolean).pop() ?? "";
