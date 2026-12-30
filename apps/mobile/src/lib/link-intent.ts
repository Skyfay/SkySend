import { createStore } from "./store";

/**
 * How the page of a link calls the app: `skysend://?link=<the whole link, encoded>`. It names no
 * page, so version 3.7.0, which cannot read it yet, shows its start page and not an empty one.
 */
const OPEN = /^skysend:\/\/\/?\?(?:[^#]*&)?link=([^&#]*)/i;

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
  const link = OPEN.exec(address)?.[1];
  if (link === undefined) return null;
  try {
    return decodeURIComponent(link);
  } catch {
    return "";
  }
}
