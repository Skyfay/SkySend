/** The downloads as the rows of a long list, so only what is on screen gets drawn. */
import { isMedia } from "./names";
import type { Received, ReceivedFile } from "./received";

export type DownloadRow =
  | { kind: "group"; key: string; item: Received }
  | { kind: "media"; key: string; files: ReceivedFile[] }
  | { kind: "file"; key: string; file: ReceivedFile };

export const COLUMNS = 3;

/** Every download with its photos and videos in rows of three, and its other files below. */
export function downloadRows(items: readonly Received[]): DownloadRow[] {
  return items.flatMap((item): DownloadRow[] => {
    const media = item.files.filter(({ name }) => isMedia(name));
    const rows: DownloadRow[] = [{ kind: "group", key: item.id, item }];
    for (let i = 0; i < media.length; i += COLUMNS) {
      rows.push({ kind: "media", key: media[i]!.id, files: media.slice(i, i + COLUMNS) });
    }
    for (const file of item.files) {
      if (!isMedia(file.name)) rows.push({ kind: "file", key: file.id, file });
    }
    return rows;
  });
}
