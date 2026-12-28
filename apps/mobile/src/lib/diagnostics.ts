/**
 * The diagnostic log: what the app did and which errors came up. It stays on the device until the
 * person hands it on. It takes only the events below with their fixed values, so nothing has to be
 * blacked out later. Never add a field for free text, a message can hold a path or a link.
 */
import { File, Paths } from "expo-file-system";
import { z } from "zod";
import { createStore } from "./store";

const PROBLEMS = [
  ...(["tooMany", "tooLarge", "namesTooLong", "password", "wrongPassword", "oldServer"] as const),
  ...(["quota", "gone", "limited", "expired", "notAllowed", "invalidLink"] as const),
  ...(["decrypt", "network", "denied", "unknown"] as const),
] as const;
const SIZES = ["under 1 MB", "1-10 MB", "10-100 MB", "100 MB-1 GB", "1-10 GB", "over 10 GB"];
const COUNTS = ["1", "2-5", "6-20", "over 20"];

/** What is known about an error without its message. */
const failure = {
  problem: z.enum(PROBLEMS).optional(),
  status: z.int().min(100).max(599).optional(),
  type: z.enum(["TypeError", "RangeError", "ReferenceError", "SyntaxError", "ZodError"]).optional(),
  /** Why a pairing failed. */
  pairing: z
    .enum([
      ...(["code_invalid", "busy", "new_code", "wrong_code", "rejected", "expired"] as const),
      ...(["timeout", "origin_mismatch", "suite_mismatch", "rate_limited"] as const),
      ...(["invalid_link", "unavailable"] as const),
    ])
    .optional(),
  /** The code a module of the app gave it, never one from a server. */
  code: z
    .string()
    .regex(/^ERR_[A-Z_]{1,60}$/)
    .optional(),
  /** The number iOS gave it. */
  native: z.int().min(-99_999).max(99_999).optional(),
  /** Where in the code of the app it happened, as line and column. */
  frames: z
    .array(z.string().regex(/^\d{1,6}:\d{1,8}$/))
    .max(6)
    .optional(),
};
const result = z.enum(["done", "cancelled", "failed"]);
const kind = z.enum(["send", "receive"]);

const eventSchema = z.discriminatedUnion("event", [
  z.strictObject({ event: z.literal("start") }),
  z.strictObject({ event: z.literal("app"), state: z.enum(["active", "background"]) }),
  z.strictObject({ event: z.literal("network"), state: z.enum(["online", "offline"]) }),
  z.strictObject({
    event: z.literal("server"),
    state: z.enum(["answers", "fails"]),
    // The server is foreign, so nothing but a version gets through.
    version: z
      .string()
      .regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}(-(alpha|beta|rc)\.\d{1,3})?$/)
      .optional()
      .catch(undefined),
    ...failure,
  }),
  z.strictObject({ event: z.literal("links"), state: z.enum(["ok", "waiting", "lost"]) }),
  z.strictObject({
    event: z.literal("transfer"),
    kind,
    size: z.enum(SIZES),
    files: z.enum(COUNTS).optional(),
  }),
  z.strictObject({
    event: z.literal("transfer-end"),
    kind,
    result,
    phase: z.enum(["preparing", "moving", "finishing"]).optional(),
    percent: z.int().min(0).max(100),
    seconds: z.int().nonnegative(),
    ...failure,
  }),
  z.strictObject({
    event: z.literal("action"),
    action: z.enum([
      ...([
        "send-note",
        "find-link",
        "unlock-file",
        "open-note",
        "delete-link",
        "sign-in",
      ] as const),
      ...(["pick-photos", "pick-camera", "pick-files", "pick-folder", "take-shared"] as const),
      ...(["save-photos", "save-folder", "pair-send", "pair-receive"] as const),
    ]),
    result,
    ...failure,
  }),
  z.strictObject({ event: z.literal("crash"), ...failure }),
]);

export type LogEvent = z.infer<typeof eventSchema>;
export type Failure = Pick<
  Extract<LogEvent, { event: "crash" }>,
  "problem" | "status" | "type" | "pairing" | "code" | "native" | "frames"
>;
export type LoggedAction = Extract<LogEvent, { event: "action" }>["action"];
const entrySchema = z.object({ at: z.int().nonnegative(), of: eventSchema });
type Entry = z.infer<typeof entrySchema>;

export const LOG_DAYS = 7;
const MOST = 400;
/** These come again with every look at the server or the list, so only a change counts. */
const ON_CHANGE: ReadonlySet<string> = new Set(["server", "links"]);

/** The oldest entry first. */
export const log = createStore<readonly Entry[]>([]);

/** In the cache, so it is in no backup. */
const file = () => new File(Paths.cache, "diagnostics.jsonl");
/** The copy that is handed on. */
const copy = () => new File(Paths.cache, "skysend-diagnostics.txt");

const fresh = (entries: readonly Entry[], now: number) =>
  entries.filter(({ at }) => at <= now && now - at < LOG_DAYS * 86_400_000).slice(-MOST);

/** What an earlier run wrote. Whatever does not look like an entry is left out. */
export function entriesFrom(text: string, now: number): Entry[] {
  const entries = text.split("\n").flatMap((line) => {
    try {
      const parsed = entrySchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  return fresh(entries, now);
}

/** Notes an event. The app never depends on it, so it never throws. */
export function record(event: LogEvent): void {
  const parsed = eventSchema.safeParse(event);
  if (!parsed.success) return;
  const of = parsed.data;
  const last =
    ON_CHANGE.has(of.event) && log.get().findLast((entry) => entry.of.event === of.event);
  if (last && JSON.stringify(last.of) === JSON.stringify(of)) return;
  const now = Date.now();
  log.set(fresh([...log.get(), { at: now, of }], now));
  try {
    file().writeSync(
      log
        .get()
        .map((entry) => JSON.stringify(entry))
        .join("\n"),
    );
  } catch {
    // Without room on the device the log lasts until the app ends.
  }
}

/** Reads the log of earlier runs and starts the one of this run. */
export function startLog(): void {
  try {
    if (copy().exists) copy().delete();
    if (file().exists) log.set(entriesFrom(file().textSync(), Date.now()));
  } catch {
    // The system clears the cache as well.
  }
  record({ event: "start" });
}

export function deleteLog(): void {
  log.set([]);
  for (const each of [file(), copy()]) if (each.exists) each.delete();
}

/** Sizes and numbers only as steps, an exact size could tell one file from another. */
export const sizeStep = (bytes: number) =>
  SIZES[[1, 10, 100, 1024, 10_240].filter((mb) => bytes >= mb * 1024 ** 2).length]!;
export const countStep = (count: number) => COUNTS[[2, 6, 21].filter((n) => count >= n).length]!;
const roomStep = (bytes: number) =>
  ["under 1 GB", "1-5 GB", "5-20 GB", "over 20 GB"][
    [1, 5, 20].filter((gb) => bytes >= gb * 1024 ** 3).length
  ]!;

/** The log as the person sees it and hands it on, the last event first. */
export function logText(
  entries: readonly Entry[],
  about: readonly string[],
  freeBytes: number,
): string {
  const server = entries.findLast(({ of }) => of.event === "server" && of.version)?.of;
  const head = [
    ...about,
    `Server ${(server?.event === "server" && server.version) || "unknown"}`,
    `Free space ${roomStep(freeBytes)}`,
    "Times in UTC",
  ];
  const lines = entries.toReversed().map(({ at, of: { event, ...fields } }) => {
    const time = new Date(at).toISOString().slice(0, 19).replace("T", " ");
    const values = Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}=${Array.isArray(value) ? value.join(",") : value}`);
    return [time, event, ...values].join("  ");
  });
  return [...head, "", ...lines].join("\n");
}

/** Writes the text to a file for the mail or the share menu and returns its address. */
export function writeLogCopy(text: string): string {
  const target = copy();
  target.writeSync(text);
  return target.uri;
}
