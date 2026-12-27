import { File, Paths } from "expo-file-system";
import { trimTrailingSlashes } from "@skysend/transfer";
import { z } from "zod";
import { instanceColor } from "./palette";
import { createStore } from "./store";

const defaultsSchema = z.object({
  /** Null takes what the server suggests. */
  expireSec: z.number().nullable().catch(null).default(null),
  limit: z.number().nullable().catch(null).default(null),
  password: z.boolean().catch(false).default(false),
});
/** What new links of one kind start with. */
export type LinkDefaults = z.infer<typeof defaultsSchema>;
const NO_DEFAULTS: LinkDefaults = { expireSec: null, limit: null, password: false };

const serverDefaultsSchema = z.object({
  file: defaultsSchema.catch(NO_DEFAULTS).default(NO_DEFAULTS),
  note: defaultsSchema.catch(NO_DEFAULTS).default(NO_DEFAULTS),
});
/** The same for files and notes, since a server offers other values for each. */
export type ServerDefaults = z.infer<typeof serverDefaultsSchema>;
const NO_SERVER_DEFAULTS: ServerDefaults = { file: NO_DEFAULTS, note: NO_DEFAULTS };

/** The settings hold no secret, so they are a plain file. */
const savedSchema = z.object({
  /** The servers used so far, the last one first, each with the color it had. */
  servers: z
    .array(z.object({ url: z.string(), color: z.string().nullable() }))
    .catch([])
    .default([]),
  /** The app starts with this server. Without one it asks on every start. */
  startWith: z.string().nullable().catch(null).default(null),
  /** By the address of the server they were chosen for. */
  linkDefaults: z.record(z.string(), serverDefaultsSchema).catch({}).default({}),
  introSeen: z.boolean().catch(false).default(false),
  /** What the first version of the prototype wrote: only the chosen server. */
  server: z.string().nullable().optional(),
});
export interface SavedSettings {
  servers: Array<{ url: string; color: string | null }>;
  startWith: string | null;
  linkDefaults: Record<string, ServerDefaults>;
  introSeen: boolean;
}
export interface Settings extends SavedSettings {
  /** The server in use, null until one is chosen. Not saved, `startWith` is. */
  server: string | null;
}

const file = () => new File(Paths.document, "settings.json");

/** The settings of a start, from what the last run saved. */
export function settingsFrom(saved: unknown): Settings {
  const parsed = savedSchema.safeParse(saved);
  if (!parsed.success) {
    return { server: null, servers: [], startWith: null, linkDefaults: {}, introSeen: false };
  }
  const { servers, startWith, server, linkDefaults, introSeen } = parsed.data;
  return {
    server: startWith,
    servers: servers.length === 0 && server ? [{ url: server, color: null }] : servers,
    startWith,
    linkDefaults,
    introSeen,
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
  const { servers, startWith, linkDefaults, introSeen } = settings.get();
  file().writeSync(
    JSON.stringify({ servers, startWith, linkDefaults, introSeen } satisfies SavedSettings),
  );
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

export const markIntroSeen = () => save({ introSeen: true });

/** What new links on a server start with. */
export const defaultsOf = ({ linkDefaults }: Settings, server: string): ServerDefaults =>
  linkDefaults[server] ?? NO_SERVER_DEFAULTS;

export const setDefaults = (server: string, defaults: ServerDefaults) =>
  save({ linkDefaults: { ...settings.get().linkDefaults, [server]: defaults } });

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
  const { servers, startWith, linkDefaults } = settings.get();
  const { [url]: _gone, ...others } = linkDefaults;
  save({
    linkDefaults: others,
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
