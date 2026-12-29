import { arrivedLink, linkFrom } from "@/lib/link-intent";

/**
 * The way back from a login is no page, `src/lib/session.ts` listens for it. Neither is what
 * another app shares, `src/lib/incoming.ts` takes it over. A share link holds its key and must
 * never become a route, so it waits in `src/lib/link-intent.ts`. The router stays where it is, or
 * starts as always when the app was not running.
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  const link = linkFrom(path);
  if (link !== null) arrivedLink.set(link);
  else if (!/^skysend:\/\/(auth|expo-sharing)/.test(path)) return path;
  return initial ? "/" : null;
}
