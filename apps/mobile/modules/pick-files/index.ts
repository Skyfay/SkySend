/**
 * The pickers of the system for photos, files and a folder. The ones of Expo copy every file
 * before they answer, one after another, so the app shows nothing for as long as that takes. This
 * one answers as soon as the picker closes, and the app takes over the files with `take`.
 */
import { requireNativeModule, type NativeModule } from "expo";

export type PickKind = "photos" | "files" | "folder";

/** A chosen file that still lies where it was. */
export interface PickedItem {
  id: string;
  /** Where it lies below the chosen folder, with its name. Empty without a folder. */
  path: string;
}

export interface Picked {
  /** What the system calls the chosen folder. */
  folder?: string | null;
  items: PickedItem[];
  /** The folder holds more files than the limit, `items` is empty then. */
  more: boolean;
}

/** The copy of a file in the cache of the app. */
export interface TakenFile {
  uri: string;
  name: string;
  image: boolean;
}

declare class PickFilesModule extends NativeModule {
  /**
   * Null when someone changed their mind. The photo picker allows no more than `limit`, the one
   * for files knows no limit and may answer with more, a folder is read only up to there. 0 means
   * no limit.
   */
  pick(kind: PickKind, limit: number): Promise<Picked | null>;
  /** Copies a file into the cache. A cloud may have to bring it first. */
  take(id: string): Promise<TakenFile>;
  /** Forgets files, and stops the copies of them that still run. */
  release(ids: string[]): Promise<void>;
}

export default requireNativeModule<PickFilesModule>("PickFiles");
