/** Brings received files to where the person wants them. */
import { Directory, File } from "expo-file-system";
import { folderName, numberedName } from "./names";
import { DeniedError } from "./problems";
import type { ReceivedFile } from "./received";

/** The app may not add to the photo library. */
export class PhotosDeniedError extends DeniedError {}

/** Asks for a folder and copies the files there. Null when nothing was chosen. */
export async function saveToFolder(
  files: readonly ReceivedFile[],
): Promise<{ place: string | null } | null> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (err) {
    if (err instanceof Error && /cancell?ed/i.test(err.message)) return null;
    throw err;
  }
  for (const { file, name } of files) {
    if (folder.uri.startsWith("content:")) {
      // Android finds a free name on its own.
      await file.copy(folder);
    } else {
      let number = 1;
      while (new File(folder, numberedName(name, number)).exists) number++;
      await file.copy(new File(folder, numberedName(name, number)));
    }
  }
  return { place: folderName(folder.uri) };
}

/**
 * Adds photos and videos to the library of iOS. It asks only for the right to add, not to look.
 * One the library does not take leaves the others alone. Returns how many it took.
 */
export async function saveToPhotos(files: readonly ReceivedFile[]): Promise<number> {
  // Left out of the Android app, where it would ask for the right to read every photo.
  const library = await import("expo-media-library/legacy");
  const { granted } = await library.requestPermissionsAsync(true);
  if (!granted) throw new PhotosDeniedError();
  let saved = 0;
  for (const { file } of files) {
    try {
      await library.saveToLibraryAsync(file.uri);
      saved++;
    } catch {
      // Not every video has a format the library knows.
    }
  }
  return saved;
}
