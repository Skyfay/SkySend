/** What the selection holds, put together for its pages: folders, subfolders and the limits. */
import { uniqueNames, zipSize, type ServerConfig } from "@skysend/transfer";
import type { PickedFile } from "./files";

/** A chosen folder, which shows as one tile. */
export interface FolderTile {
  /** The id of the folder, unique among the tiles like the address of a file. */
  uri: string;
  name: string;
  size: number;
  files: PickedFile[];
}

export const sizeOf = (files: readonly PickedFile[]): number =>
  files.reduce((sum, file) => sum + file.size, 0);

/** The files and folders in the order they were chosen. */
export function tilesOf(files: readonly PickedFile[]): Array<PickedFile | FolderTile> {
  const folders = new Map<string, FolderTile>();
  const tiles: Array<PickedFile | FolderTile> = [];
  for (const file of files) {
    if (!file.folder) {
      tiles.push(file);
      continue;
    }
    const { id, name } = file.folder;
    let tile = folders.get(id);
    if (!tile) {
      tile = { uri: id, name, size: 0, files: [] };
      folders.set(id, tile);
      tiles.push(tile);
    }
    tile.files.push(file);
    tile.size += file.size;
  }
  return tiles;
}

/** The files of a folder by the subfolder they lie in, the ones right in the folder first. */
export function sectionsOf(
  files: readonly PickedFile[],
): Array<{ path: string; files: PickedFile[] }> {
  const sections = new Map<string, PickedFile[]>([["", []]]);
  for (const file of files) {
    const path = file.folder?.path.split("/").slice(0, -1).join("/") ?? "";
    const section = sections.get(path);
    if (section) section.push(file);
    else sections.set(path, [file]);
  }
  return [...sections]
    .map(([path, list]) => ({ path, files: list }))
    .filter((section) => section.files.length > 0);
}

/** The names the files are sent under. In a zip a folder keeps its place. */
export function sentNames(files: readonly PickedFile[]): string[] {
  if (files.length === 1) return [files[0]!.name];
  return uniqueNames(
    files.map(({ name, folder }) => (folder ? `${folder.name}/${folder.path}` : name)),
  );
}

/** The files as the server gets them, for their size as one upload. */
export function sentEntries(files: readonly PickedFile[]): Array<{ name: string; size: number }> {
  return sentNames(files).map((name, i) => ({ name, size: files[i]!.size }));
}

/** What the server takes at once, and what of it is left. */
export interface Room {
  most: number;
  mostBytes: number;
  /** Below zero when there are too many, like after a change of the server. */
  left: number;
  /** Little enough to tell. */
  scarce: boolean;
  /** More bytes than the server takes at once. */
  tooLarge: boolean;
}

/** The size the server compares with its limit, several files count as one zip. */
export const sentSize = (files: readonly PickedFile[]): number =>
  files.length > 1 ? zipSize(sentEntries(files)) : sizeOf(files);

export function roomFor(config: ServerConfig, files: readonly PickedFile[]): Room {
  const most = config.fileMaxFilesPerUpload;
  const left = most - files.length;
  const mostBytes = config.fileMaxSize;
  return {
    most,
    mostBytes,
    left,
    scarce: left <= most / 10,
    tooLarge: sentSize(files) > mostBytes,
  };
}
