/** What the names of files and folders say. */

/** "clip.mov" as "clip (2).mov", for a folder that has a file of that name already. */
export function numberedName(name: string, number: number): string {
  if (number < 2) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${number})${name.slice(dot)}` : `${name} (${number})`;
}

const MEDIA = /\.(jpe?g|png|heic|heif|gif|webp|dng|mov|mp4|m4v)$/i;

const IMAGE = /\.(jpe?g|png|heic|heif|gif|webp)$/i;

/** Whether a file of this name shows as a picture. */
export const isImage = (name: string): boolean => IMAGE.test(name);

/** Whether a file of this name is a video. */
export const isVideo = (name: string): boolean => /\.(mov|mp4|m4v)$/i.test(name);

/**
 * Whether one picture can stand for all of these files: a photo does for an album, but not for a
 * mix with documents.
 */
export const isAlbum = (names: readonly string[]): boolean => names.every(isMedia);

/** The ending of a name for its sign, like "PDF". Empty when there is none worth showing. */
export function kindOf(name: string): string {
  const ending = /[^.]\.([a-z0-9]{1,5})$/i.exec(name)?.[1];
  return ending ? ending.toUpperCase() : "";
}

/** Whether the photo library takes a file of this name. */
export const isMedia = (name: string): boolean => MEDIA.test(name);

/**
 * How a person calls the folder behind an address, null for one whose name says nothing, like
 * the root of iCloud Drive or of the device.
 */
export function folderName(uri: string): string | null {
  let path = uri;
  try {
    path = decodeURIComponent(uri);
  } catch {
    // Not encoded.
  }
  const name = path.replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
  if (name === "com~apple~CloudDocs") return "iCloud Drive";
  return name === "" || name === "File Provider Storage" ? null : name;
}

/**
 * Whether an address on Android belongs to another app. `own` is the id of this app, and all its
 * providers start with it.
 */
export function isForeign(uri: string, own: string | null): boolean {
  const authority = /^content:\/\/([^/?#]+)/.exec(uri)?.[1];
  if (!authority || !own) return false;
  try {
    // The system decodes it, and allows the number of a user in front.
    return !decodeURIComponent(authority).split("@").pop()!.startsWith(own);
  } catch {
    return false;
  }
}

/** The name of a photo that was just taken: "Photo 2026-12-27 14.05.09.jpg". */
export function photoName(uri: string, at: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join("-");
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(".");
  const ending = /\.(\w+)$/.exec(uri)?.[1]?.toLowerCase().replace("jpeg", "jpg") ?? "jpg";
  return `Photo ${day} ${time}.${ending}`;
}
