import { File, Paths } from "expo-file-system";
import { trimTrailingSlashes } from "@skysend/transfer";
import { z } from "zod";
import { instanceColor } from "./palette";
import { createStore } from "./store";

/** The settings hold no secret, so they are a plain file. */
const savedSchema = z.object({
  /** The servers used so far, the last one first, each with the color it had. */
  servers: z
    .array(z.object({ url: z.string(), color: z.string().nullable() }))
    .catch([])
    .default([]),
  /** The app starts with this server. Without one it asks on every start. */
  startWith: z.string().nullable().catch(null).default(null),
  /** What the first version of the prototype wrote: only the chosen server. */
  server: z.string().nullable().optional(),
});
export interface SavedSettings {
  servers: Array<{ url: string; color: string | null }>;
  startWith: string | null;
}
export interface Settings extends SavedSettings {
  /** The server in use, null until one is chosen. Not saved, `startWith` is. */
  server: string | null;
}

const file = () => new File(Paths.document, "settings.json");

/** The settings of a start, from what the last run saved. */
export function settingsFrom(saved: unknown): Settings {
  const parsed = savedSchema.safeParse(saved);
  if (!parsed.success) return { server: null, servers: [], startWith: null };
  const { servers, startWith, server } = parsed.data;
  return {
    server: startWith,
    servers: servers.length === 0 && server ? [{ url: server, color: null }] : servers,
    startWith,
  };
}

function load(): Settings {
  try {
    return settingsFrom(JSON.parse(file().textSync()));
  } catch {
    return settingsFrom(null);
  }
}

export const settings = createStore<Settings>(load());

function save(change: Partial<Settings>): void {
  settings.set({ ...settings.get(), ...change });
  const { servers, startWith } = settings.get();
  file().writeSync(JSON.stringify({ servers, startWith } satisfies SavedSettings));
}

/** Uses a server from now on, and on every start if `always`. */
export function chooseServer(url: string, customColor: string | null, always: boolean): void {
  const others = settings.get().servers.filter((known) => known.url !== url);
  save({
    server: url,
    servers: [{ url, color: instanceColor(customColor) }, ...others],
    startWith: always ? url : null,
  });
}

/** Starts with a server from now on, or asks on every start. */
export const setStartWith = (url: string | null) => save({ startWith: url });

/** Keeps the color an instance has now, so the next start shows it at once. */
export function setColor(url: string, customColor: string | null): void {
  const color = instanceColor(customColor);
  const { servers } = settings.get();
  if (servers.some((known) => known.url === url && known.color !== color)) {
    save({ servers: servers.map((known) => (known.url === url ? { url, color } : known)) });
  }
}

/** Takes a server off the list. The one in use stays, so the app never loses its server. */
export function forgetServer(url: string): void {
  const { servers, startWith } = settings.get();
  save({
    servers: servers.filter((known) => known.url !== url),
    startWith: startWith === url ? null : startWith,
  });
}

/** The color of the server in use, null for SkySend green. */
export function colorOf({ server, servers }: Settings): string | null {
  return servers.find((known) => known.url === server)?.color ?? null;
}

/** The origin of an address someone typed, https unless they say otherwise. Null for no address. */
export function serverFrom(text: string): string | null {
  const typed = trimTrailingSlashes(text.trim());
  if (!typed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    return url.hostname.includes(".") || url.hostname === "localhost" || url.port
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
