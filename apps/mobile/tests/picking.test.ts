import { beforeEach, describe, expect, it, vi } from "vitest";

const { native, deleted } = vi.hoisted(() => ({
  native: { take: vi.fn(), release: vi.fn(async () => {}) },
  deleted: [] as string[],
}));
vi.mock("../modules/pick-files", () => ({ default: native }));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    size = 10;
    constructor(private readonly uri: string) {}
    delete() {
      deleted.push(this.uri);
    }
  },
}));
vi.mock("@/lib/job", () => ({}));
vi.mock("@/lib/notes", () => ({}));
vi.mock("@/lib/problems", () => ({ DeniedError: Error }));

import type { ServerConfig } from "@skysend/transfer";
import type { PickedFile } from "@/lib/files";
import { pickedFiles, removePicked } from "@/lib/outgoing";
import { arriving, cancelArriving, takeOver } from "@/lib/picking";
import { roomFor, sectionsOf, sentNames, tilesOf } from "@/lib/selection";

const choice = (paths: string[], folder: string | null = null) => ({
  folder,
  more: false,
  items: paths.map((path, i) => ({ id: `${path}#${i}`, path: folder === null ? "" : path })),
});
const copyOf = (id: string) => {
  const name = id.split("#")[0]!.split("/").pop()!;
  return { uri: `file:///cache/picked/${id}`, name, image: false };
};
const names = () => pickedFiles.get().map(({ name }) => name);

beforeEach(() => {
  pickedFiles.set([]);
  deleted.length = 0;
  native.take.mockReset().mockImplementation(async (id: string) => copyOf(id));
  native.release.mockClear();
});

describe("takeOver", () => {
  it("copies several at once and keeps the order they were chosen in", async () => {
    const waiting = new Map<string, () => void>();
    native.take.mockImplementation(
      (id: string) => new Promise((resolve) => waiting.set(id, () => resolve(copyOf(id)))),
    );
    const over = takeOver(choice(["a", "b", "c", "d", "e"]), "");
    expect([...waiting.keys()]).toEqual(["a#0", "b#1", "c#2", "d#3"]);
    expect(arriving.get()).toMatchObject({ before: 0, total: 5, done: 0 });
    for (const id of ["d#3", "a#0", "c#2", "b#1"]) waiting.get(id)!();
    await vi.waitFor(() => expect(waiting.has("e#4")).toBe(true));
    waiting.get("e#4")!();
    expect(await over).toEqual([]);
    expect(names()).toEqual(["a", "b", "c", "d", "e"]);
    expect(arriving.get()).toBeNull();
  });

  it("goes on without a file that does not work, and tells of it", async () => {
    native.take.mockImplementation(async (id: string) => {
      if (id === "b#1") throw new Error("gone");
      return copyOf(id);
    });
    expect(await takeOver(choice(["a", "b", "c"]), "")).toHaveLength(1);
    expect(names()).toEqual(["a", "c"]);
  });

  it("leaves nothing of its own behind when it is cancelled", async () => {
    await takeOver(choice(["before"]), "");
    let finish = () => {};
    native.take.mockImplementation((id: string) =>
      id === "b#1"
        ? new Promise((resolve) => (finish = () => resolve(copyOf(id))))
        : Promise.resolve(copyOf(id)),
    );
    const over = takeOver(choice(["a", "b"]), "");
    await vi.waitFor(() => expect(names()).toEqual(["before", "a"]));
    cancelArriving();
    expect(names()).toEqual(["before"]);
    expect(arriving.get()).toBeNull();
    expect(native.release).toHaveBeenLastCalledWith(["a#0", "b#1"]);
    finish();
    expect(await over).toEqual([]);
    expect(names()).toEqual(["before"]);
    expect(deleted.sort()).toEqual(["file:///cache/picked/a#0", "file:///cache/picked/b#1"]);
  });
});

describe("a folder", () => {
  const add = () =>
    takeOver(choice(["a.txt", "Trip/b.txt", "Trip/b.txt", "c.txt"], "x"), "Holiday");

  it("is one tile, in the place it was chosen", async () => {
    await takeOver(choice(["first.txt"]), "");
    await add();
    await takeOver(choice(["last.txt"]), "");
    const tiles = tilesOf(pickedFiles.get());
    expect(tiles.map(({ name, size }) => [name, size])).toEqual([
      ["first.txt", 10],
      ["Holiday", 40],
      ["last.txt", 10],
    ]);
    removePicked((tiles[1] as { files: PickedFile[] }).files);
    expect(names()).toEqual(["first.txt", "last.txt"]);
  });

  it("shows its files by subfolder", async () => {
    await add();
    const sections = sectionsOf(pickedFiles.get());
    expect(sections.map(({ path, files }) => [path, files.length])).toEqual([
      ["", 2],
      ["Trip", 2],
    ]);
  });

  it("keeps its place in the zip, and a file on its own does not", async () => {
    await add();
    expect(sentNames(pickedFiles.get())).toEqual([
      "Holiday/a.txt",
      "Holiday/Trip/b.txt",
      "Holiday/Trip/b (2).txt",
      "Holiday/c.txt",
    ]);
    expect(sentNames(pickedFiles.get().slice(1, 2))).toEqual(["b.txt"]);
  });
});

describe("roomFor", () => {
  const files = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ name: `${i}`, size: 10 }) as PickedFile);
  const config = { fileMaxFilesPerUpload: 200, fileMaxSize: 100_000 } as ServerConfig;

  it("tells what is left once it is little", () => {
    expect(roomFor(config, files(179))).toMatchObject({ left: 21, scarce: false });
    expect(roomFor(config, files(187))).toMatchObject({ left: 13, scarce: true });
    expect(roomFor(config, files(337))).toMatchObject({ left: -137 });
  });

  it("counts the bytes the way the upload does", () => {
    const small = { ...config, fileMaxSize: 20 };
    expect(roomFor(small, files(1)).tooLarge).toBe(false);
    // The zip around them is larger than both together.
    expect(roomFor(small, files(2)).tooLarge).toBe(true);
  });
});
