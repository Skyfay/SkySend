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
