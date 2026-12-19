/**
 * The relay of device pairing (issue #132): numbered channels that carry a handful of small,
 * end-to-end encrypted messages between the device that has a share link (host, "A") and the
 * device that wants it (guest, "B").
 *
 * The server only checks form: the order of message types per state, the sender's role by its
 * token, and the exact length of every message. It cannot tell whether a code was right and
 * never sees the secret digits of the code. Everything lives in memory, nothing goes to disk or
 * into SQLite, and the server is single-instance, like the rate limiter.
 *
 * States:
 *
 *   waiting --join (with msg1)--> handshake --msg2--> handshake2 --msg3--> confirming --sealed--> done
 *      ^                             |                    |                    |
 *      +--- deadline without msg2 ---+-- or msg3 ---------+                    +--reject------> closed
 *      +--- fail (from A, rotates the sid) ------------------------------------+   (10th fail: closed)
 *      +--- drop (from A, msg1 unusable: no password was tested, no failure counted)
 *   any --cancel (A), code deadline, lifetime, confirmation deadline--> closed
 *
 * A closed channel stays readable for a short drain time, so a queued last message still
 * reaches a device that was not polling, and its number stays blocked for a cooldown before
 * anyone else gets it: a second device may still be typing that code. A sealed link nobody
 * picked up yet stays as long as the receiving device keeps trying. A channel whose link the
 * guest picked up is gone at once and its number free after a short cooldown that no network
 * is charged for. Only the answers may have been lost on the way, so for as long as a sealed
 * link would wait, the guest's token still gets the same link again and the host's token gets
 * a repeated sealed answered as delivered, whoever has the number by then, even when the
 * number was picked up again in that time.
 *
 * A number in its drain time or cooldown still counts against the network of the host that
 * held it, so opening and cancelling channels in a loop cannot use up every number.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PAIR_CHANNEL_DIGITS, pairChannelMax } from "@skysend/crypto";

export const PAIR_LIMITS = {
  /** How long a code is valid while it waits for a guest. */
  codeMs: 5 * 60_000,
  /** From join (msg1) to msg2 from A, which may be a background tab for a moment. */
  msg2Ms: 60_000,
  /** From msg2 to msg3 from B, which computes it right away. */
  msg3Ms: 10_000,
  /** The person on A confirms or rejects within this time. */
  confirmMs: 2 * 60_000,
  /** Hard lifetime of a channel. */
  lifetimeMs: 15 * 60_000,
  /** A freed number is not handed out again before this. */
  cooldownMs: 120_000,
  /** A finished channel keeps its last messages for this long. */
  drainMs: 30_000,
  /**
   * A sealed link nobody picked up stays this long: the receiving device polls on through
   * network errors for the decision time and half a minute more (PAIR_CONFIRM_MS + 30 s).
   */
  sealedKeepMs: 150_000,
  /** A number whose link was picked up waits this long, for a second device typing the code. */
  pickedUpCooldownMs: 30_000,
  /** Failed attempts (wrong code) per channel, then it closes. */
  maxFailures: 10,
  /** Channel numbers of three digits in the code (001 to 999), see `pairLimitsFor`. */
  maxChannel: 999,
  /** Below maxChannel, so freed numbers can sit out their cooldown while the instance is busy. */
  maxOpenGlobal: 800,
  maxOpenPerIp: 3,
  /**
   * Numbers one IPv4 /24 or IPv6 /48 holds, open, draining or cooling down, so a single network
   * cannot take them all.
   */
  maxHeldPerNet: 30,
  createPerIp: { max: 10, windowMs: 10 * 60_000 },
  /** New channels per IPv4 /24 or IPv6 /48. */
  createPerNet: { max: 60, windowMs: 10 * 60_000 },
  peekPerIp: { max: 60, windowMs: 10 * 60_000 },
  joinPerIp: { max: 20, windowMs: 10 * 60_000 },
  failedJoinsPerIp: { max: 10, windowMs: 60 * 60_000, blockMs: 10 * 60_000 },
  /** One long poll waits at most this long. */
  waitMs: 25_000,
};

export type PairLimits = typeof PAIR_LIMITS;

/**
 * The limits that follow from the length of the channel (PAIRING_CHANNEL_DIGITS): every number
 * the code can carry, four in five of them open at once, and for two digits a smaller share
 * per network.
 */
export function pairLimitsFor(channelDigits: number): Partial<PairLimits> {
  const maxChannel = pairChannelMax(channelDigits);
  return {
    maxChannel,
    maxOpenGlobal: Math.floor(maxChannel * 0.8),
    maxHeldPerNet: channelDigits === 2 ? 10 : 30,
  };
}

/**
 * The network of an address in the form the limits count by (`toLimitKey`): an IPv4 address
 * gives its /24, an IPv6 /64 key its /48. Anything else stays as it is.
 */
export function networkOf(ip: string): string {
  const v4 = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(ip);
  if (v4) return `${v4[1]}.0/24`;
  const v6 = /^([0-9a-f]{1,4}:[0-9a-f]{1,4}:[0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/i.exec(ip);
  if (v6) return `${v6[1]!.toLowerCase()}::/48`;
  return ip;
}

type State = "waiting" | "handshake" | "handshake2" | "confirming" | "done" | "closed";
export type Role = "host" | "guest";

/** What a device receives through `wait`. `data` is base64url. */
export interface PairEvent {
  type:
    | "msg1"
    | "msg2"
    | "msg3"
    | "sealed"
    | "failed"
    | "rejected"
    | "reset"
    | "expired"
    | "closed"
    | "none";
  data?: string;
  /** For the host after a failed attempt: how many of the allowed ones are used. */
  failures?: number;
  /** With msg1: which join it belongs to. The host's msg2 or drop names it back. */
  attempt?: number;
}

interface Channel {
  number: number;
  suite: number;
  sid: string;
  origin: string;
  hostHash: Buffer;
  hostIp: string;
  /** The host's network (IPv4 /24, IPv6 /48) as an HMAC tag. */
  hostNet: string;
  guestHash: Buffer | null;
  /** The guest's address as an HMAC tag, for its failed joins. Never the address itself. */
  guestIp: string | null;
  /**
   * The guest whose attempt just ended (wrong code, handshake deadline). It may be between two
   * polls, so its last event waits here for one more poll instead of being dropped.
   */
  retired: { hash: Buffer; events: PairEvent[] } | null;
  state: State;
  failures: number;
  /**
   * Counts the joins. A host that was frozen may still answer the msg1 of a guest whose attempt
   * the relay already reset, after a new guest joined: the number tells the two apart.
   */
  attempt: number;
  createdAt: number;
  codeDeadline: number;
  stepDeadline: number;
  closedAt: number;
  queues: Record<Role, PairEvent[]>;
  waiters: Record<Role, ((event: PairEvent) => void) | null>;
}

export type PairError =
  | "code_invalid"
  | "busy"
  | "stale"
  | "suite_mismatch"
  | "origin_mismatch"
  | "wrong_state"
  | "forbidden"
  | "rate_limited"
  | "full";

export type Result<T> = { ok: true; value: T } | { ok: false; error: PairError };

interface Counter {
  hits: number[];
  blockedUntil: number;
}

function hashToken(token: Buffer): Buffer {
  return createHash("sha256").update(token).digest();
}

export interface PairRelayOptions {
  /** Digits of the channel in a code, PAIRING_CHANNEL_DIGITS. Sets the limits that follow. */
  channelDigits?: number;
  limits?: Partial<PairLimits>;
  now?: () => number;
}

export function createPairRelay(options: PairRelayOptions = {}) {
  const channelDigits = options.channelDigits ?? PAIR_CHANNEL_DIGITS;
  const limits: PairLimits = {
    ...PAIR_LIMITS,
    ...pairLimitsFor(channelDigits),
    ...options.limits,
  };
  const now = options.now ?? Date.now;
  const channels = new Map<number, Channel>();
  /**
   * Numbers that left the map but are still cooling down, with the network that held them.
   * A picked up link charges no network (`hostNet` empty).
   */
  const cooldown = new Map<number, { until: number; hostNet: string }>();
  /**
   * Picked up channels by the hash of each side's token, so a later pickup of the same number
   * cannot overwrite them: a repeated sealed of the host is answered as done, the guest gets
   * the link again. Tokens are 32 random bytes, a lookup by their hash tells nothing.
   */
  const delivered = new Map<
    string,
    { number: number; role: Role; sealed: PairEvent; until: number }
  >();

  /** The side of a picked up channel this token belongs to, while its tombstone lasts. */
  function deliveredTo(number: number, token: Buffer): { role: Role; sealed: PairEvent } | null {
    const gone = delivered.get(hashToken(token).toString("base64url"));
    if (!gone || gone.until <= now() || gone.number !== number) return null;
    return { role: gone.role, sealed: gone.sealed };
  }
  const counters = new Map<string, Counter>();
  // IPs are counted only as HMACs with a key that lives in memory, like the request limit.
  const ipKey = randomBytes(32);

  const ipHash = (kind: string, ip: string) =>
    `${kind}:${createHmac("sha256", ipKey).update(ip).digest("base64url")}`;

  function hits(kind: string, ip: string, windowMs: number): Counter {
    return hitsOf(ipHash(kind, ip), windowMs);
  }

  function hitsOf(key: string, windowMs: number): Counter {
    let c = counters.get(key);
    if (!c) {
      c = { hits: [], blockedUntil: 0 };
      counters.set(key, c);
    }
    const t = now();
    c.hits = c.hits.filter((h) => t - h < windowMs);
    return c;
  }

  /** Counts one action, false when the limit is used up. */
  function take(kind: string, ip: string, limit: { max: number; windowMs: number }): boolean {
    const c = hits(kind, ip, limit.windowMs);
    if (c.hits.length >= limit.max) return false;
    c.hits.push(now());
    return true;
  }

  function joinBlocked(ip: string): boolean {
    return hits("failed", ip, limits.failedJoinsPerIp.windowMs).blockedUntil > now();
  }

  /** Books a failed join for an address, given as its `ipHash("failed", ...)` tag. */
  function failedJoin(tag: string | null): void {
    if (!tag) return;
    const c = hitsOf(tag, limits.failedJoinsPerIp.windowMs);
    c.hits.push(now());
    if (c.hits.length >= limits.failedJoinsPerIp.max) {
      c.blockedUntil = now() + limits.failedJoinsPerIp.blockMs;
      c.hits = [];
    }
  }

  function deliver(ch: Channel, role: Role, event: PairEvent): void {
    const waiter = ch.waiters[role];
    if (waiter) {
      ch.waiters[role] = null;
      waiter(event);
    } else {
      ch.queues[role].push(event);
    }
  }

  function close(ch: Channel, state: "done" | "closed", toHost?: PairEvent, toGuest?: PairEvent) {
    ch.state = state;
    ch.closedAt = now();
    if (toHost) deliver(ch, "host", toHost);
    if (toGuest && ch.guestHash) deliver(ch, "guest", toGuest);
  }

  /** Takes a channel out of the map and ends the polls still waiting on it. */
  function remove(ch: Channel): void {
    channels.delete(ch.number);
    for (const role of ["host", "guest"] as const) {
      ch.waiters[role]?.({ type: "closed" });
      ch.waiters[role] = null;
    }
  }

  /**
   * The guest has the sealed link: the code was used, so the channel is gone and its number
   * free after a short cooldown. A tombstone keeps the answers both sides may have missed.
   */
  function pickedUp(ch: Channel, sealed: PairEvent): void {
    if (channels.get(ch.number) !== ch || !ch.guestHash) return;
    remove(ch);
    const t = now();
    const until = t + limits.sealedKeepMs;
    const keep = (hash: Buffer, role: Role) =>
      delivered.set(hash.toString("base64url"), { number: ch.number, role, sealed, until });
    keep(ch.hostHash, "host");
    keep(ch.guestHash, "guest");
    cooldown.set(ch.number, { until: t + limits.pickedUpCooldownMs, hostNet: "" });
  }

  /** Ends the guest's attempt with a last event it can still pick up with its token. */
  function retireGuest(ch: Channel, last: PairEvent): void {
    deliver(ch, "guest", last);
    failedJoin(ch.guestIp);
    ch.retired = ch.guestHash ? { hash: ch.guestHash, events: ch.queues.guest } : null;
    ch.guestHash = null;
    ch.guestIp = null;
    ch.queues.guest = [];
  }

  /**
   * Back to waiting after a handshake deadline, or a msg1 the host dropped: no attempt spent,
   * the guest's join was void. A msg1 still queued for a host that was away goes with it, so
   * the host does not answer a guest who is gone.
   */
  function resetHandshake(ch: Channel, last: PairEvent = { type: "reset" }): void {
    retireGuest(ch, last);
    ch.queues.host = ch.queues.host.filter((event) => event.type !== "msg1");
    deliver(ch, "host", { type: "reset" });
    ch.state = "waiting";
  }

  /** Applies every deadline that has passed. Runs on access and from the sweep. */
  function tick(ch: Channel): void {
    const t = now();
    if (ch.state === "done" || ch.state === "closed") return;
    if (t >= ch.createdAt + limits.lifetimeMs) {
      close(ch, "closed", { type: "expired" }, { type: "expired" });
      return;
    }
    if (ch.state === "waiting" && t >= ch.codeDeadline) {
      close(ch, "closed", { type: "expired" });
    } else if ((ch.state === "handshake" || ch.state === "handshake2") && t >= ch.stepDeadline) {
      resetHandshake(ch);
    } else if (ch.state === "confirming" && t >= ch.stepDeadline) {
      close(ch, "closed", { type: "expired" }, { type: "rejected" });
    }
  }

  function sweep(): void {
    const t = now();
    for (const ch of channels.values()) {
      tick(ch);
      // A sealed link still waiting for its device stays as long as that device keeps trying.
      const keep =
        ch.state === "done" && ch.queues.guest.some((event) => event.type === "sealed")
          ? limits.sealedKeepMs
          : limits.drainMs;
      if ((ch.state === "done" || ch.state === "closed") && t >= ch.closedAt + keep) {
        remove(ch);
        cooldown.set(ch.number, { until: ch.closedAt + limits.cooldownMs, hostNet: ch.hostNet });
      }
    }
    for (const [n, held] of cooldown) if (t >= held.until) cooldown.delete(n);
    for (const [n, gone] of delivered) if (t >= gone.until) delivered.delete(n);
    for (const [k, c] of counters) {
      if (c.blockedUntil <= t && c.hits.every((h) => t - h >= limits.failedJoinsPerIp.windowMs)) {
        counters.delete(k);
      }
    }
  }

  function isOpen(ch: Channel): boolean {
    return ch.state !== "done" && ch.state !== "closed";
  }

  function freeNumber(): number | null {
    for (let n = 1; n <= limits.maxChannel; n++) {
      if (channels.has(n)) continue;
      const held = cooldown.get(n);
      if (held !== undefined && held.until > now()) continue;
      return n;
    }
    return null;
  }

  function lookup(number: number): Channel | null {
    const ch = channels.get(number);
    if (!ch) return null;
    tick(ch);
    return ch;
  }

  function roleOf(ch: Channel, token: Buffer): Role | "retired" | null {
    const h = hashToken(token);
    if (timingSafeEqual(h, ch.hostHash)) return "host";
    if (ch.guestHash && timingSafeEqual(h, ch.guestHash)) return "guest";
    if (ch.retired && timingSafeEqual(h, ch.retired.hash)) return "retired";
    return null;
  }

  const newToken = () => randomBytes(32);

  return {
    limits,
    channelDigits,
    sweep,

    /** Number of open channels, for tests and the global cap. */
    openCount(): number {
      let n = 0;
      for (const ch of channels.values()) if (isOpen(ch)) n++;
      return n;
    },

    create(
      ip: string,
      input: { suite: number; sid: string; origin: string },
    ): Result<{ channel: number; hostToken: Buffer; expiresAt: number }> {
      let open = 0;
      let mine = 0;
      let held = 0;
      const ipTag = ipHash("host", ip);
      const net = networkOf(ip);
      const netTag = ipHash("net", net);
      const t = now();
      for (const ch of channels.values()) {
        tick(ch);
        // A closed channel in its drain time still holds its number.
        if (ch.hostNet === netTag) held++;
        if (!isOpen(ch)) continue;
        open++;
        if (ch.hostIp === ipTag) mine++;
      }
      for (const n of cooldown.values()) if (n.hostNet === netTag && n.until > t) held++;
      if (open >= limits.maxOpenGlobal) return { ok: false, error: "full" };
      if (mine >= limits.maxOpenPerIp) return { ok: false, error: "rate_limited" };
      if (held >= limits.maxHeldPerNet) return { ok: false, error: "rate_limited" };
      if (!take("create", ip, limits.createPerIp)) return { ok: false, error: "rate_limited" };
      if (!take("createNet", net, limits.createPerNet)) return { ok: false, error: "rate_limited" };
      const number = freeNumber();
      if (number === null) return { ok: false, error: "full" };
      const token = newToken();
      channels.set(number, {
        number,
        suite: input.suite,
        sid: input.sid,
        origin: input.origin,
        hostHash: hashToken(token),
        hostIp: ipTag,
        hostNet: netTag,
        guestHash: null,
        guestIp: null,
        retired: null,
        state: "waiting",
        failures: 0,
        attempt: 0,
        createdAt: t,
        codeDeadline: t + limits.codeMs,
        stepDeadline: 0,
        closedAt: 0,
        queues: { host: [], guest: [] },
        waiters: { host: null, guest: null },
      });
      return {
        ok: true,
        value: { channel: number, hostToken: token, expiresAt: t + limits.codeMs },
      };
    },

    peek(
      ip: string,
      number: number,
    ): Result<{ suite: number; sid: string; origin: string; busy: boolean }> {
      if (!take("peek", ip, limits.peekPerIp)) return { ok: false, error: "rate_limited" };
      const ch = lookup(number);
      if (!ch || !isOpen(ch)) return { ok: false, error: "code_invalid" };
      return {
        ok: true,
        value: { suite: ch.suite, sid: ch.sid, origin: ch.origin, busy: ch.state !== "waiting" },
      };
    },

    join(
      ip: string,
      input: { channel: number; sid: string; suite: number; origin: string; msg1: string },
    ): Result<{ guestToken: Buffer }> {
      if (joinBlocked(ip) || !take("join", ip, limits.joinPerIp)) {
        return { ok: false, error: "rate_limited" };
      }
      const ch = lookup(input.channel);
      if (!ch || !isOpen(ch)) {
        failedJoin(ipHash("failed", ip));
        return { ok: false, error: "code_invalid" };
      }
      if (ch.state !== "waiting") return { ok: false, error: "busy" };
      if (input.suite !== ch.suite) return { ok: false, error: "suite_mismatch" };
      if (input.origin !== ch.origin) return { ok: false, error: "origin_mismatch" };
      if (input.sid !== ch.sid) return { ok: false, error: "stale" };
      const token = newToken();
      ch.guestHash = hashToken(token);
      ch.guestIp = ipHash("failed", ip);
      ch.queues.guest = [];
      ch.state = "handshake";
      ch.attempt++;
      ch.stepDeadline = now() + limits.msg2Ms;
      deliver(ch, "host", { type: "msg1", data: input.msg1, attempt: ch.attempt });
      return { ok: true, value: { guestToken: token } };
    },

    /**
     * A message from a device. `data` is already checked for its exact length by the route.
     * Returns the error, or null when it was accepted.
     */
    send(
      number: number,
      token: Buffer,
      type: "msg2" | "msg3" | "sealed" | "fail" | "drop" | "rotate" | "reject" | "cancel",
      data?: string,
      /** For msg2 and drop: the attempt of the msg1 they answer. */
      attempt?: number,
    ): PairError | null {
      // The guest picked the link up and the channel is gone. Only the answer to the host's
      // sealed may have been lost, so the same sealed again is done, not an error.
      const gone = deliveredTo(number, token);
      if (gone) return type === "sealed" && gone.role === "host" ? null : "forbidden";
      const ch = lookup(number);
      if (!ch) return "forbidden";
      const role = roleOf(ch, token);
      if (!role) return "forbidden";
      if (type === "sealed" && role === "host" && ch.state === "done") return null;
      if (!isOpen(ch) || role === "retired") return "wrong_state";
      const t = now();

      if (role === "guest") {
        if (type !== "msg3" || ch.state !== "handshake2") return "wrong_state";
        ch.state = "confirming";
        ch.stepDeadline = t + limits.confirmMs;
        deliver(ch, "host", { type: "msg3", data });
        return null;
      }

      switch (type) {
        case "msg2":
          if (ch.state !== "handshake" || attempt !== ch.attempt) return "wrong_state";
          ch.state = "handshake2";
          ch.stepDeadline = t + limits.msg3Ms;
          deliver(ch, "guest", { type: "msg2", data });
          return null;
        case "sealed":
          if (ch.state !== "confirming") return "wrong_state";
          close(ch, "done", undefined, { type: "sealed", data });
          return null;
        case "reject":
          if (ch.state !== "confirming") return "wrong_state";
          close(ch, "closed", undefined, { type: "rejected" });
          return null;
        case "fail":
          // A wrong code. `data` is the sid of the new code A shows from now on.
          if (ch.state !== "confirming") return "wrong_state";
          ch.failures++;
          retireGuest(ch, { type: "failed" });
          if (ch.failures >= limits.maxFailures) {
            close(ch, "closed");
            return null;
          }
          ch.state = "waiting";
          ch.sid = data!;
          ch.codeDeadline = t + limits.codeMs;
          return null;
        case "drop":
          // A msg1 the host could not use (not a valid share). No password was tested, so the
          // code and the failure count stay, but the guest's join counts as a failed one.
          if (ch.state !== "handshake" || attempt !== ch.attempt) return "wrong_state";
          resetHandshake(ch, { type: "failed" });
          return null;
        case "rotate":
          // "New code" on A while nobody is joined: a new sid and a fresh code deadline.
          if (ch.state !== "waiting") return "wrong_state";
          ch.sid = data!;
          ch.codeDeadline = t + limits.codeMs;
          return null;
        case "cancel":
          close(ch, "closed", undefined, { type: "closed" });
          return null;
        default:
          return "wrong_state";
      }
    },

    /** The state the host needs after a failure or a rotation. */
    status(number: number): { failures: number; codeDeadline: number } | null {
      const ch = channels.get(number);
      return ch ? { failures: ch.failures, codeDeadline: ch.codeDeadline } : null;
    },

    /**
     * Long poll: the next event for this device, or `none` after `waitMs`. A second poll of the
     * same device replaces the first, which gets `none`.
     */
    wait(number: number, token: Buffer, signal?: AbortSignal): Promise<PairEvent> | PairError {
      // The answer that carried the link may never have reached the guest: it gets it again.
      const gone = deliveredTo(number, token);
      if (gone) return Promise.resolve(gone.role === "guest" ? gone.sealed : { type: "closed" });
      const ch = lookup(number);
      if (!ch) return "forbidden";
      const role = roleOf(ch, token);
      if (!role) return "forbidden";
      if (role === "retired") {
        return Promise.resolve(ch.retired!.events.shift() ?? { type: "closed" });
      }
      const queued = ch.queues[role].shift();
      if (queued) {
        if (role === "guest" && queued.type === "sealed") pickedUp(ch, queued);
        return Promise.resolve(queued);
      }
      if (!isOpen(ch)) return Promise.resolve({ type: "closed" });
      ch.waiters[role]?.({ type: "none" });
      return new Promise<PairEvent>((resolve) => {
        const timer = setTimeout(() => finish({ type: "none" }), limits.waitMs);
        const finish = (event: PairEvent) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          if (ch.waiters[role] === finish) ch.waiters[role] = null;
          resolve(event);
          if (role === "guest" && event.type === "sealed") pickedUp(ch, event);
        };
        const onAbort = () => {
          // The device went away mid-poll: nothing is consumed, the event stays for the next.
          if (ch.waiters[role] === finish) ch.waiters[role] = null;
          clearTimeout(timer);
          resolve({ type: "none" });
        };
        signal?.addEventListener("abort", onAbort);
        ch.waiters[role] = finish;
      });
    },
  };
}

export type PairRelay = ReturnType<typeof createPairRelay>;
