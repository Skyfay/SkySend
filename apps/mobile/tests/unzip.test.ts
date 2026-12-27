import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { zipStream } from "@skysend/transfer";
import { lastPart, listZip, readItem, UnzipError, type ZipSource } from "@/lib/unzip";

const sourceOf = (bytes: Uint8Array): ZipSource => ({
  size: bytes.byteLength,
  read: (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)),
});

const bytesOf = async (parts: AsyncIterable<Uint8Array>) => {
  const all: Uint8Array[] = [];
  for await (const part of parts) all.push(part);
  return new Uint8Array(Buffer.concat(all));
};

const text = (value: string) => new TextEncoder().encode(value);
const entry = (name: string, content: Uint8Array) => ({
  name,
  size: content.byteLength,
  stream: () => new Blob([content as Uint8Array<ArrayBuffer>]).stream(),
});

describe("unzip", () => {
  it("reads the zip an upload of several files makes", async () => {
    const files = [
      entry("a.txt", text("one")),
      entry("Ferien/ü.txt", text("two")),
      entry("0", text("")),
    ];
    const zip = new Uint8Array(await new Response(zipStream(files)).arrayBuffer());
    const source = sourceOf(zip);
    const items = await listZip(source);
    expect(items.map(({ name, size }) => [name, size])).toEqual([
      ["a.txt", 3],
      ["Ferien/ü.txt", 3],
      ["0", 0],
    ]);
    expect(await bytesOf(readItem(source, items[1]!))).toEqual(text("two"));
    expect(await bytesOf(readItem(source, items[2]!))).toEqual(text(""));
  });

  it("reads a compressed zip of an older version and leaves out folders", async () => {
    const long = text("SkySend ".repeat(50_000));
    const source = sourceOf(zipSync({ "dir/": new Uint8Array(), "dir/long.txt": long }));
    const items = await listZip(source);
    expect(items).toHaveLength(1);
    expect(items[0]!.deflated).toBe(true);
    expect(await bytesOf(readItem(source, items[0]!))).toEqual(long);
  });

  it("stops at a file that is larger than the zip says", async () => {
    const source = sourceOf(zipSync({ a: text("a".repeat(100_000)) }));
    const [item] = await listZip(source);
    await expect(bytesOf(readItem(source, { ...item!, size: 1000 }))).rejects.toThrow(UnzipError);
    await expect(bytesOf(readItem(source, { ...item!, size: 200_000 }))).rejects.toThrow(
      UnzipError,
    );
  });

  it("refuses what is no zip or is cut off", async () => {
    const zip = zipSync({ a: text("abc") });
    await expect(listZip(sourceOf(text("no zip")))).rejects.toThrow(UnzipError);
    await expect(listZip(sourceOf(zip.slice(20)))).rejects.toThrow(UnzipError);
    const broken = zip.slice();
    broken[broken.length - 3] = 0xff;
    await expect(listZip(sourceOf(broken))).rejects.toThrow(UnzipError);
  });

  it("takes only the last part of a path", () => {
    expect(lastPart("../../etc/passwd")).toBe("passwd");
    expect(lastPart("a\\b.txt")).toBe("b.txt");
    expect(lastPart("/")).toBe("");
  });
});
