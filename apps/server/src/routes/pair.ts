import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  PAIR_CHANNEL_DIGITS_MAX,
  pairChannelMax,
  PAIR_MSG1_LENGTH,
  PAIR_MSG2_LENGTH,
  PAIR_MSG3_LENGTH,
  PAIR_SEALED_LENGTH,
  PAIR_SID_LENGTH,
  PAIR_SUITE,
  toBase64url,
} from "@skysend/crypto";
import { getConfig } from "../lib/config.js";
import type { PairError, PairRelay } from "../lib/pair-channels.js";
import { base64urlBytes } from "../lib/request-validation.js";
import { getClientIp } from "../middleware/rate-limit.js";
import { requireJson } from "../middleware/require-json.js";

/**
 * Device pairing relay, design in issue #132. Every route is a JSON POST with a fixed path:
 * the channel number and the tokens never go into the path or the query, which the request
 * logger records. Tokens travel in `X-Pair-Token`. A cancel as the page goes away is a
 * `fetch` with `keepalive`, not `navigator.sendBeacon`, which can set neither the header nor
 * the JSON content type `requireJson` asks for.
 */

// Any length an instance may use. A number past this instance's channels finds no channel.
const channelField = z.number().int().min(1).max(pairChannelMax(PAIR_CHANNEL_DIGITS_MAX));
// The canonical base64url of an exact number of bytes, kept as the string the clients sent.
const exactBytes = (length: number) =>
  base64urlBytes(length).transform((bytes) => toBase64url(new Uint8Array(bytes)));
const originField = z
  .string()
  .max(512)
  .refine((value) => {
    try {
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  });

const createSchema = z.object({
  suite: z.number().int().min(0).max(255),
  sid: exactBytes(PAIR_SID_LENGTH),
  origin: originField,
});
const peekSchema = z.object({ channel: channelField });
const joinSchema = z.object({
  channel: channelField,
  sid: exactBytes(PAIR_SID_LENGTH),
  suite: z.number().int().min(0).max(255),
  origin: originField,
  msg1: exactBytes(PAIR_MSG1_LENGTH),
});
const attemptField = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const msgSchema = z.discriminatedUnion("type", [
  z.object({
    channel: channelField,
    type: z.literal("msg2"),
    data: exactBytes(PAIR_MSG2_LENGTH),
    attempt: attemptField,
  }),
  z.object({ channel: channelField, type: z.literal("msg3"), data: exactBytes(PAIR_MSG3_LENGTH) }),
  z.object({
    channel: channelField,
    type: z.literal("sealed"),
    data: exactBytes(PAIR_SEALED_LENGTH),
  }),
  z.object({ channel: channelField, type: z.literal("fail"), data: exactBytes(PAIR_SID_LENGTH) }),
  z.object({
    channel: channelField,
    type: z.literal("rotate"),
    data: exactBytes(PAIR_SID_LENGTH),
  }),
  z.object({ channel: channelField, type: z.literal("drop"), attempt: attemptField }),
  z.object({ channel: channelField, type: z.literal("reject") }),
  z.object({ channel: channelField, type: z.literal("cancel") }),
]);
const waitSchema = z.object({ channel: channelField });
const tokenSchema = base64urlBytes(32);

const STATUS: Record<PairError, 403 | 404 | 409 | 429 | 503> = {
  code_invalid: 404,
  busy: 409,
  stale: 409,
  suite_mismatch: 409,
  origin_mismatch: 409,
  wrong_state: 409,
  forbidden: 403,
  rate_limited: 429,
  full: 503,
};

function fail(c: Context, error: PairError) {
  const headers: Record<string, string> = {};
  if (error === "full" || error === "rate_limited") headers["Retry-After"] = "60";
  return c.json({ error }, STATUS[error], headers);
}

/** Parses the body. A Zod error is answered without echoing or logging the body. */
async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return null;
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Turns every pairing endpoint off when PAIRING_ENABLED is false. */
async function pairingGuard(c: Context, next: () => Promise<void>) {
  if (!getConfig().PAIRING_ENABLED) return c.json({ error: "Not found" }, 404);
  await next();
}

export function createPairRoute(relay: PairRelay) {
  const route = new Hono();
  const ip = (c: Context) => getClientIp(c, getConfig().TRUST_PROXY);
  const invalid = (c: Context) => c.json({ error: "Invalid request" }, 400);

  route.use("*", pairingGuard);
  route.use("*", requireJson);
  route.use(
    "*",
    bodyLimit({ maxSize: 4096, onError: (c) => c.json({ error: "Request body too large" }, 413) }),
  );

  /** POST /api/pair - A opens a channel for its code. */
  route.post("/", async (c) => {
    const input = await body(c, createSchema);
    if (!input) return invalid(c);
    // Only the suite of this build. A tab from before a deploy must reload.
    if (input.suite !== PAIR_SUITE) return fail(c, "suite_mismatch");
    const result = relay.create(ip(c), input);
    if (!result.ok) return fail(c, result.error);
    return c.json({
      channel: result.value.channel,
      hostToken: toBase64url(new Uint8Array(result.value.hostToken)),
      expiresAt: result.value.expiresAt,
      channelDigits: relay.channelDigits,
    });
  });

  /** POST /api/pair/peek - B looks at a channel without locking it. */
  route.post("/peek", async (c) => {
    const input = await body(c, peekSchema);
    if (!input) return invalid(c);
    const result = relay.peek(ip(c), input.channel);
    if (!result.ok) return fail(c, result.error);
    return c.json(result.value);
  });

  /** POST /api/pair/join - B joins with its first message, so a join always does work. */
  route.post("/join", async (c) => {
    const input = await body(c, joinSchema);
    if (!input) return invalid(c);
    const result = relay.join(ip(c), input);
    if (!result.ok) return fail(c, result.error);
    return c.json({ guestToken: toBase64url(new Uint8Array(result.value.guestToken)) });
  });

  /** POST /api/pair/msg - the next message of a device. */
  route.post("/msg", async (c) => {
    const input = await body(c, msgSchema);
    if (!input) return invalid(c);
    const token = tokenSchema.safeParse(c.req.header("X-Pair-Token"));
    if (!token.success) return fail(c, "forbidden");
    const data = "data" in input ? input.data : undefined;
    const attempt = "attempt" in input ? input.attempt : undefined;
    const error = relay.send(input.channel, token.data, input.type, data, attempt);
    if (error) return fail(c, error);
    if (input.type === "fail") {
      const status = relay.status(input.channel);
      return c.json({
        failures: status?.failures ?? relay.limits.maxFailures,
        maxFailures: relay.limits.maxFailures,
        closed: (status?.failures ?? relay.limits.maxFailures) >= relay.limits.maxFailures,
        expiresAt: status?.codeDeadline ?? 0,
      });
    }
    if (input.type === "rotate") {
      return c.json({ expiresAt: relay.status(input.channel)?.codeDeadline ?? 0 });
    }
    return c.body(null, 204);
  });

  /** POST /api/pair/wait - long poll for the next event of a device. */
  route.post("/wait", async (c) => {
    const input = await body(c, waitSchema);
    if (!input) return invalid(c);
    const token = tokenSchema.safeParse(c.req.header("X-Pair-Token"));
    if (!token.success) return fail(c, "forbidden");
    const result = relay.wait(input.channel, token.data, c.req.raw.signal);
    if (typeof result === "string") return fail(c, result);
    return c.json(await result);
  });

  return route;
}
