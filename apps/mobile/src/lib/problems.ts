import { ApiError, PairingError } from "@skysend/transfer";
import i18n from "@/i18n";
import { CancelledError } from "./bytes";
import { record, type Failure, type LoggedAction } from "./diagnostics";
import { formatBytes } from "./format";

/** A problem the app has a sentence for, `problem.<code>` in the translations. */
export class AppError extends Error {
  constructor(
    public readonly code:
      "tooMany" | "tooLarge" | "namesTooLong" | "password" | "wrongPassword" | "oldServer",
    public readonly values: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** The person has not allowed the app to use something of the device. */
export class DeniedError extends Error {}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function problemOf(err: unknown): NonNullable<Failure["problem"]> {
  if (err instanceof AppError) return err.code;
  if (err instanceof DeniedError) return "denied";
  if (err instanceof ApiError) {
    if ((err.status === 413 || err.status === 429) && /quota/i.test(err.message)) return "quota";
    if (err.status === 404 || err.status === 410) return "gone";
    if (err.status === 429) return "limited";
    if (err.status === 401) return "expired";
    if (err.status === 403) return "notAllowed";
  }
  const message = messageOf(err);
  if (/^Invalid URL|fragment|URL path must be/.test(message)) return "invalidLink";
  if (/decrypt|truncation|base64url|HTTP 410|status 410/i.test(message)) return "decrypt";
  if (
    /network|connect|resolve host|offline|timed out|unreachable|fetch failed|end of stream/i.test(
      message,
    )
  ) {
    return "network";
  }
  return "unknown";
}

/** Whether the other side did not answer at all. */
export const isSilence = (err: unknown): boolean => problemOf(err) === "network";

/** The sentence for an error. The person never sees a stack or a status. */
export function problemText(err: unknown): string {
  const t = i18n.t;
  if (err instanceof AppError) {
    const { size, ...rest } = err.values;
    return t(`problem.${err.code}`, {
      ...rest,
      ...(typeof size === "number" ? { size: formatBytes(size) } : {}),
    });
  }
  const problem = problemOf(err);
  if (problem === "expired" || problem === "notAllowed") return t(`signIn.${problem}`);
  if (problem === "unknown" || problem === "denied") {
    return t("problem.unknown", { message: messageOf(err) });
  }
  return t(`problem.${problem}`);
}

export const isCancelled = (err: unknown): boolean => err instanceof CancelledError;

const TYPES = ["TypeError", "RangeError", "ReferenceError", "SyntaxError", "ZodError"] as const;

/** An error for the log: what kind it is and where it came from, never what its message says. */
export function failureOf(err: unknown): Failure {
  const problem = problemOf(err);
  if (err instanceof ApiError) return { problem, status: err.status };
  if (err instanceof PairingError) return { problem, pairing: err.reason };
  if (!(err instanceof Error) || err instanceof AppError) return { problem };
  const code = "code" in err && typeof err.code === "string" ? err.code : "";
  const native = /\bCode=(-?\d{1,5})\b/.exec(err.message)?.[1];
  // Only the places in the code of the app, which every install has in common.
  const frames = [...(err.stack ?? "").matchAll(/^\s+at .*:(\d{1,6}):(\d{1,8})\)?$/gm)]
    .slice(0, 6)
    .map(([, line, column]) => `${line}:${column}`);
  return {
    problem,
    type: TYPES.find((name) => name === err.name),
    code: /^ERR_[A-Z_]{1,60}$/.test(code) ? code : undefined,
    native: native === undefined ? undefined : Number(native),
    frames: problem === "unknown" && frames.length > 0 ? frames : undefined,
  };
}

/** Runs an action and notes in the log how it ended. */
export async function noted<T>(action: LoggedAction, work: () => Promise<T>): Promise<T> {
  try {
    const value = await work();
    record({ event: "action", action, result: "done" });
    return value;
  } catch (err) {
    if (isCancelled(err)) record({ event: "action", action, result: "cancelled" });
    else record({ event: "action", action, result: "failed", ...failureOf(err) });
    throw err;
  }
}

/** Notes an error nobody caught, before the app deals with it as usual. */
export function watchCrashes(): void {
  const usual = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((err: unknown, fatal?: boolean) => {
    record({ event: "crash", ...failureOf(err) });
    usual(err, fatal);
  });
}
