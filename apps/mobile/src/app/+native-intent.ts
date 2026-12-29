/**
 * The way back from a login is no page, `src/lib/session.ts` listens for it. Neither is what
 * another app shares, `src/lib/incoming.ts` takes it over. The router stays where it is, or starts
 * as always when the app was not running.
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!/^skysend:\/\/(auth|expo-sharing)/.test(path)) return path;
  return initial ? "/" : null;
}
