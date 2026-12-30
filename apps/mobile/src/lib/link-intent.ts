import { createStore } from "./store";

/** How the page of a link calls the app: `skysend://open?link=<the whole link, encoded>`. */
const OPEN = /^skysend:\/\/open\b/i;
const LINK = /[?&]link=([^&#]*)/;

/**
 * A link the system handed over, until the app led someone to it. Only in memory, since it holds
 * its key.
 */
export const arrivedLink = createStore<string | null>(null);

/**
 * The share link in an address the system opens the app with, or null when it stands for something
 * else. Whether it is complete shows when the app looks it up.
 */
export function linkFrom(address: string): string | null {
  if (/^https?:\/\//i.test(address)) return address;
  if (!OPEN.test(address)) return null;
  try {
    return decodeURIComponent(LINK.exec(address)?.[1] ?? "");
  } catch {
    return "";
  }
}
