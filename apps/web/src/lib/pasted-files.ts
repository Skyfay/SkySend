/** How old an `image.png` may be and still count as made by the paste itself. */
const FRESH_MS = 5_000;

const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as `2026-12-27-143005`, which every file system takes in a name. */
function stamp(date: Date): string {
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Browsers call every pasted screenshot `image.png` and date it to the paste. It gets a name
 * that tells two of them apart. A file copied in the file manager keeps its own name, also a
 * real `image.png`, since it carries the date of its last change.
 */
function nameScreenshot(file: File, now: Date): File {
  const extension = /^image\.(\w+)$/.exec(file.name)?.[1];
  if (!extension || !file.type.startsWith("image/")) return file;
  if (Math.abs(now.getTime() - file.lastModified) > FRESH_MS) return file;
  return new File([file], `clipboard-${stamp(now)}.${extension}`, {
    type: file.type,
    lastModified: file.lastModified,
  });
}

/** Whether the paste belongs to a field the user types in, which keeps it. */
function isInField(target: EventTarget | null): boolean {
  return (
    target instanceof Element && target.closest("input, textarea, [contenteditable]") !== null
  );
}

/** The files and screenshots of a paste on the page. Empty for text and for a paste into a field. */
export function pastedFiles(event: ClipboardEvent, now = new Date()): File[] {
  if (event.defaultPrevented || isInField(event.target)) return [];
  return Array.from(event.clipboardData?.files ?? [], (file) => nameScreenshot(file, now));
}
