/** The ways files come into the app: the photo library, the camera, and files and folders. */
import * as ImagePicker from "expo-image-picker";
import PickFiles, { type Picked, type PickedItem, type PickKind } from "../../modules/pick-files";
import { discardPicked, pickedFile, type PickedFile } from "./files";
import { isMedia, photoName } from "./names";
import { addPicked, pickedFiles, removePicked } from "./outgoing";
import { DeniedError } from "./problems";
import { createStore } from "./store";

/** The app may not use the camera. */
export class CameraDeniedError extends DeniedError {}

export type Source = PickKind | "camera";

/** Takes a photo. Null when someone changed their mind. */
export async function takePhoto(): Promise<PickedFile | null> {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync();
  if (!granted) throw new CameraDeniedError();
  const result = await ImagePicker.launchCameraAsync({
    // The original as it is, nothing is converted or made smaller.
    quality: 1,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    mediaTypes: ["images"],
  });
  const uri = result.assets?.[0]?.uri;
  // The camera names a photo by a random number, which says nothing to who gets it.
  return uri ? pickedFile(uri, photoName(uri, new Date()), { image: true, photo: true }) : null;
}

/** What is being taken over right now. */
export interface Arriving {
  /** So many files were there already. */
  before: number;
  total: number;
  done: number;
  bytes: number;
  /** The files belong to a folder, which shows as one tile. */
  folder: boolean;
}

export const arriving = createStore<Arriving | null>(null);

/** Copies at the same time. More only wait for each other. */
const AT_ONCE = 4;
/** The page follows at most this often, more would only keep it busy. */
const SHOW_MS = 250;

let stop: (() => void) | null = null;

/** Stops taking over and lets go of what came with the same choice. */
export const cancelArriving = (): void => stop?.();

const forget = (items: readonly PickedItem[]) =>
  void PickFiles.release(items.map(({ id }) => id)).catch(() => {});

/** Lets go of chosen files the app does not take. */
export const leave = ({ items }: Picked): void => forget(items);

/**
 * Takes chosen files over into the selection, several at once and in the order they were chosen.
 * Returns the errors of those that did not work, none of them holds up the others.
 */
export async function takeOver({ folder, items }: Picked, folderName: string): Promise<unknown[]> {
  cancelArriving();
  const home = folder === undefined || folder === null ? null : { id: items[0]?.id ?? "" };
  /** Undefined for one that is still on its way, null for one that did not work. */
  const taken: Array<PickedFile | null | undefined> = items.map(() => undefined);
  const errors: unknown[] = [];
  const before = pickedFiles.get().length;
  let live = true;
  let next = 0;
  let done = 0;
  let bytes = 0;
  let shown = 0;

  const show = () => {
    const ready: PickedFile[] = [];
    for (; shown < items.length && taken[shown] !== undefined; shown++) {
      const file = taken[shown];
      if (file) ready.push(file);
    }
    if (ready.length > 0) addPicked(ready);
    arriving.set({ before, total: items.length, done, bytes, folder: home !== null });
  };
  const work = async () => {
    while (live && next < items.length) {
      const at = next++;
      const { id, path } = items[at]!;
      try {
        const { uri, name, image } = await PickFiles.take(id);
        const file = pickedFile(uri, name, { image, photo: isMedia(name) });
        if (home) file.folder = { ...home, name: folderName, path };
        if (live) taken[at] = file;
        else discardPicked([file]);
        bytes += file.size;
      } catch (err) {
        taken[at] = null;
        errors.push(err);
      }
      done++;
    }
  };

  stop = () => {
    live = false;
    stop = null;
    clearInterval(timer);
    forget(items);
    removePicked(taken.filter((file) => !!file));
    arriving.set(null);
  };
  show();
  const timer = setInterval(show, SHOW_MS);
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (!live) return [];
  clearInterval(timer);
  stop = null;
  show();
  arriving.set(null);
  forget(items);
  return errors;
}
