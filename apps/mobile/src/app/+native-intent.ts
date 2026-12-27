/**
 * The way back from a login is no page. `src/lib/session.ts` listens for it, and the router stays
 * where it is. When the system ended the app meanwhile, the app starts as always.
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!path.startsWith("skysend://auth")) return path;
  return initial ? "/" : null;
}
