/** A mail as an address the system opens in the mail app the person chose. */

/** No system says how long such an address may be. This holds about the last hundred entries. */
const MOST = 8000;

const LEFT_OUT = "(older entries left out)";

/** Whole lines from the start of the text, as many as fit. The log has its last event first. */
function linesThatFit(text: string, room: number): string {
  if (encodeURIComponent(text).length <= room) return text;
  const kept: string[] = [];
  let left = room - encodeURIComponent(LEFT_OUT).length;
  for (const line of text.split("\n")) {
    left -= encodeURIComponent(`${line}\n`).length;
    if (left < 0) break;
    kept.push(line);
  }
  return [...kept, LEFT_OUT].join("\n");
}

/** Leaves room to write above the text. */
export function mailto(address: string, subject: string, text: string): string {
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent("\n\n\n")}`;
  const start = `mailto:${address}?${query}`;
  return start + encodeURIComponent(linesThatFit(text, MOST - start.length));
}
