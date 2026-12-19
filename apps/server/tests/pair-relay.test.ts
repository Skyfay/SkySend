import { describe, expect, it, vi, afterEach } from "vitest";
import {
  createPairRelay,
  networkOf,
  PAIR_LIMITS,
  pairLimitsFor,
} from "../src/lib/pair-channels.js";

// The in-memory state machine of the pairing relay, driven with a fake clock.

const SID = "AAAAAAAAAAAAAAAAAAAAAA";
const SID2 = "BBBBBBBBBBBBBBBBBBBBBB";
const ORIGIN = "https://send.example";

function setup(limits: Partial<typeof PAIR_LIMITS> = {}) {
  let t = 1_000_000;
  const relay = createPairRelay({ now: () => t, limits: { waitMs: 50, ...limits } });
  const advance = (ms: number) => {
    t += ms;
    relay.sweep();
  };
  const open = (ip = "10.0.0.1") => {
    const r = relay.create(ip, { suite: 1, sid: SID, origin: ORIGIN });
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const join = (channel: number, ip = "10.0.0.2", over: Record<string, unknown> = {}) =>
    relay.join(ip, { channel, sid: SID, suite: 1, origin: ORIGIN, msg1: "m1", ...over });
  const next = async (channel: number, token: Buffer) => {
    const r = relay.wait(channel, token);
    if (typeof r === "string") return r;
    return r;
  };
  return { relay, advance, open, join, next };
}

/** Runs one handshake up to confirming. */
async function toConfirming(s: ReturnType<typeof setup>, channel: number, host: Buffer) {
  const joined = s.join(channel);
  if (!joined.ok) throw new Error(joined.error);
  const guest = joined.value.guestToken;
  const msg1 = await s.next(channel, host);
  expect(msg1).toMatchObject({ type: "msg1" });
  expect(
    s.relay.send(channel, host, "msg2", "m2", (msg1 as { attempt: number }).attempt),
  ).toBeNull();
  expect(await s.next(channel, guest)).toMatchObject({ type: "msg2" });
  expect(s.relay.send(channel, guest, "msg3", "m3")).toBeNull();
  expect(await s.next(channel, host)).toMatchObject({ type: "msg3" });
  return guest;
}

afterEach(() => vi.useRealTimers());

describe("pair relay numbers", () => {
  it("hands out the smallest free number and blocks a freed one for the cooldown", () => {
    const s = setup();
    const a = s.open();
    const b = s.open("10.0.0.3");
    expect([a.channel, b.channel]).toEqual([1, 2]);
    expect(s.relay.send(1, a.hostToken, "cancel")).toBeNull();
    s.advance(PAIR_LIMITS.drainMs);
    expect(s.open("10.0.0.4").channel).toBe(3);
    s.advance(PAIR_LIMITS.cooldownMs);
    expect(s.open("10.0.0.5").channel).toBe(1);
  });

  it("refuses more than three open channels per IP and the global cap", () => {
    const s = setup({ maxOpenGlobal: 4 });
    for (let i = 0; i < 3; i++) s.open();
    expect(s.relay.create("10.0.0.1", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    s.open("10.0.0.9");
    expect(s.relay.create("10.0.0.8", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "full",
    });
  });

  it("refuses more open channels per network than the limit, from any of its addresses", () => {
    const s = setup({ maxHeldPerNet: 4 });
    const refused = { ok: false, error: "rate_limited" };
    const create = (ip: string) => s.relay.create(ip, { suite: 1, sid: SID, origin: ORIGIN });
    for (let i = 0; i < 3; i++) s.open("10.0.0.1");
    s.open("10.0.0.2");
    expect(create("10.0.0.3")).toEqual(refused);
    expect(create("10.0.1.3").ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      for (let k = 0; k < 2; k++) s.open(`2001:db8:1:${i}::/64`);
    }
    expect(create("2001:db8:1:ff::/64")).toEqual(refused);
    expect(create("2001:db8:2:0::/64").ok).toBe(true);
  });

  it("names the network of an address the way the limits count it", () => {
    expect(networkOf("203.0.113.77")).toBe("203.0.113.0/24");
    expect(networkOf("2001:db8:aB:12::/64")).toBe("2001:db8:ab::/48");
    expect(networkOf("unknown")).toBe("unknown");
  });

  it("allows ten new channels per IP in ten minutes", () => {
    const s = setup();
    for (let i = 0; i < 10; i++) {
      const c = s.open();
      s.relay.send(c.channel, c.hostToken, "cancel");
    }
    expect(s.relay.create("10.0.0.1", { suite: 1, sid: SID, origin: ORIGIN }).ok).toBe(false);
    s.advance(10 * 60_000);
    expect(s.relay.create("10.0.0.1", { suite: 1, sid: SID, origin: ORIGIN }).ok).toBe(true);
  });
});

describe("pair relay peek and join", () => {
  it("peeks without locking and joins only with the current sid, suite and origin", () => {
    const s = setup();
    const { channel } = s.open();
    expect(s.relay.peek("10.0.0.2", channel)).toEqual({
      ok: true,
      value: { suite: 1, sid: SID, origin: ORIGIN, busy: false },
    });
    expect(s.join(channel, "10.0.0.2", { sid: SID2 })).toEqual({ ok: false, error: "stale" });
    expect(s.join(channel, "10.0.0.2", { suite: 2 })).toEqual({
      ok: false,
      error: "suite_mismatch",
    });
    expect(s.join(channel, "10.0.0.2", { origin: "https://www.send.example" })).toEqual({
      ok: false,
      error: "origin_mismatch",
    });
    expect(s.join(channel).ok).toBe(true);
    expect(s.join(channel, "10.0.0.3")).toEqual({ ok: false, error: "busy" });
    expect(s.relay.peek("10.0.0.3", channel)).toMatchObject({ ok: true, value: { busy: true } });
  });

  it("answers code_invalid for an unknown channel and counts it as a failed join", () => {
    const s = setup();
    expect(s.relay.peek("10.0.0.2", 42)).toEqual({ ok: false, error: "code_invalid" });
    for (let i = 0; i < 10; i++) expect(s.join(42).ok).toBe(false);
    const { channel } = s.open();
    // Ten failed joins block the IP for ten minutes, others still get in.
    expect(s.join(channel)).toEqual({ ok: false, error: "rate_limited" });
    expect(s.join(channel, "10.0.0.7").ok).toBe(true);
  });

  it("lifts the failed join block after ten minutes", () => {
    const s = setup();
    for (let i = 0; i < 10; i++) s.join(42);
    s.advance(10 * 60_000);
    const { channel } = s.open();
    expect(s.join(channel).ok).toBe(true);
  });

  it("limits peeks and joins per IP", () => {
    const s = setup();
    for (let i = 0; i < 60; i++) s.relay.peek("10.0.0.2", 1);
    expect(s.relay.peek("10.0.0.2", 1)).toEqual({ ok: false, error: "rate_limited" });
    const t = setup({ failedJoinsPerIp: { max: 100, windowMs: 3_600_000, blockMs: 600_000 } });
    for (let i = 0; i < 20; i++) t.join(99);
    const { channel } = t.open();
    expect(t.join(channel)).toEqual({ ok: false, error: "rate_limited" });
  });
});

describe("pair relay messages", () => {
  it("relays a full pairing in order and refuses messages out of order", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    expect(s.relay.send(channel, hostToken, "msg2", "x", 1)).toBe("wrong_state");
    const joined = s.join(channel);
    if (!joined.ok) throw new Error();
    const guest = joined.value.guestToken;
    expect(await s.next(channel, hostToken)).toEqual({ type: "msg1", data: "m1", attempt: 1 });
    expect(s.relay.send(channel, guest, "msg3", "x")).toBe("wrong_state");
    expect(s.relay.send(channel, guest, "msg2", "x", 1)).toBe("wrong_state");
    expect(s.relay.send(channel, hostToken, "msg2", "m2")).toBe("wrong_state");
    expect(s.relay.send(channel, hostToken, "msg2", "m2", 2)).toBe("wrong_state");
    expect(s.relay.send(channel, hostToken, "msg2", "m2", 1)).toBeNull();
    expect(await s.next(channel, guest)).toEqual({ type: "msg2", data: "m2" });
    expect(s.relay.send(channel, hostToken, "sealed", "x")).toBe("wrong_state");
    expect(s.relay.send(channel, guest, "msg3", "m3")).toBeNull();
    expect(await s.next(channel, hostToken)).toEqual({ type: "msg3", data: "m3" });
    expect(s.relay.send(channel, guest, "sealed", "x")).toBe("wrong_state");
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    // The guest has the link: the channel is gone, its number free after a short cooldown.
    expect(s.relay.peek("10.0.0.3", channel)).toEqual({ ok: false, error: "code_invalid" });
    expect(s.relay.send(channel, hostToken, "cancel")).toBe("forbidden");
    expect(s.open("10.0.0.4").channel).not.toBe(channel);
    s.advance(PAIR_LIMITS.pickedUpCooldownMs);
    expect(s.open("10.0.0.5").channel).toBe(channel);
  });

  it("answers a repeated sealed of the host as done, before and after the pickup", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(s.relay.send(channel, guest, "sealed", "s")).toBe("wrong_state");
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    // Gone now, the host's token still gets its answer, nobody else's does.
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(s.relay.send(channel, guest, "sealed", "s")).toBe("forbidden");
    expect(s.relay.send(channel, hostToken, "cancel")).toBe("forbidden");
    // Also after a sealed whose answer hung for a long poll and a retry.
    s.advance(40_000);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    s.advance(PAIR_LIMITS.sealedKeepMs);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBe("forbidden");
  });

  it("hands the link again to the guest whose answer got lost, even on a reused number", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    expect(await s.next(channel, hostToken)).toEqual({ type: "closed" });
    s.advance(PAIR_LIMITS.pickedUpCooldownMs);
    const other = s.open("10.0.0.8");
    expect(other.channel).toBe(channel);
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(s.relay.send(channel, hostToken, "cancel")).toBe("forbidden");
    // The new channel is untouched, and its own pickup keeps the first one's answers.
    const second = await toConfirming(s, channel, other.hostToken);
    expect(s.relay.send(channel, other.hostToken, "sealed", "t")).toBeNull();
    expect(await s.next(channel, second)).toEqual({ type: "sealed", data: "t" });
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
    expect(await s.next(channel, second)).toEqual({ type: "sealed", data: "t" });
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    s.advance(PAIR_LIMITS.sealedKeepMs);
    expect(s.relay.wait(channel, guest)).toBe("forbidden");
  });

  it("frees the number the moment a waiting guest gets the link and ends the host's poll", async () => {
    const s = setup({ waitMs: 10_000 });
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    const guestPoll = s.relay.wait(channel, guest);
    const hostPoll = s.relay.wait(channel, hostToken);
    if (typeof guestPoll === "string" || typeof hostPoll === "string") throw new Error();
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(await guestPoll).toEqual({ type: "sealed", data: "s" });
    expect(await hostPoll).toEqual({ type: "closed" });
    expect(s.relay.peek("10.0.0.3", channel)).toEqual({ ok: false, error: "code_invalid" });
  });

  it("charges no network for the short cooldown of a picked up number", async () => {
    const s = setup({ maxHeldPerNet: 1 });
    const { channel, hostToken } = s.open("10.0.0.1");
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(await s.next(channel, guest)).toMatchObject({ type: "sealed" });
    expect(s.open("10.0.0.7").channel).not.toBe(channel);
  });

  it("keeps a link nobody picked up as long as the receiving device keeps trying", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    expect(s.open("10.0.0.4").channel).not.toBe(channel);
    s.advance(PAIR_LIMITS.sealedKeepMs - 1000);
    expect(await s.next(channel, guest)).toEqual({ type: "sealed", data: "s" });
  });

  it("drops a link nobody picked up after that, its cooldown counted from the close", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBeNull();
    s.advance(PAIR_LIMITS.sealedKeepMs);
    expect(s.relay.wait(channel, guest)).toBe("forbidden");
    expect(PAIR_LIMITS.sealedKeepMs).toBeGreaterThanOrEqual(PAIR_LIMITS.cooldownMs);
    expect(s.open("10.0.0.6").channel).toBe(channel);
  });

  it("refuses an unknown token", () => {
    const s = setup();
    const { channel } = s.open();
    expect(s.relay.send(channel, Buffer.alloc(32, 7), "cancel")).toBe("forbidden");
    expect(s.relay.wait(channel, Buffer.alloc(32, 7))).toBe("forbidden");
    expect(s.relay.send(999, Buffer.alloc(32, 7), "cancel")).toBe("forbidden");
  });

  it("rotates the sid on a failure and closes after ten", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    for (let i = 1; i <= 10; i++) {
      const guest = await toConfirming(s, channel, hostToken);
      expect(s.relay.send(channel, hostToken, "fail", `sid-${i}`)).toBeNull();
      expect(s.relay.status(channel)?.failures).toBe(i);
      // The guest hears about it, and its token is void from now on.
      expect(await s.next(channel, guest)).toEqual({ type: "failed" });
      if (i < 10) {
        expect(s.relay.peek(`10.1.0.${i}`, channel)).toMatchObject({
          ok: true,
          value: { sid: `sid-${i}`, busy: false },
        });
        // Join with the rotated sid next round.
        s.relay.send(channel, hostToken, "rotate", SID);
      }
    }
    expect(s.relay.peek("10.0.0.9", channel)).toEqual({ ok: false, error: "code_invalid" });
  });

  it("lets the host reject, and the guest hears it", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    expect(s.relay.send(channel, hostToken, "reject")).toBeNull();
    expect(await s.next(channel, guest)).toEqual({ type: "rejected" });
  });

  it("rotates only while waiting", () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    expect(s.relay.send(channel, hostToken, "rotate", SID2)).toBeNull();
    expect(s.join(channel)).toEqual({ ok: false, error: "stale" });
    expect(s.join(channel, "10.0.0.2", { sid: SID2 }).ok).toBe(true);
    expect(s.relay.send(channel, hostToken, "rotate", SID)).toBe("wrong_state");
  });

  it("closes on cancel and tells a waiting guest", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const joined = s.join(channel);
    if (!joined.ok) throw new Error();
    const pending = s.relay.wait(channel, joined.value.guestToken);
    expect(s.relay.send(channel, hostToken, "cancel")).toBeNull();
    expect(await pending).toEqual({ type: "closed" });
  });
});

describe("pair relay deadlines", () => {
  it("expires a code after five minutes and a new code gets five more", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    s.advance(4 * 60_000);
    s.relay.send(channel, hostToken, "rotate", SID2);
    s.advance(4 * 60_000);
    expect(s.relay.peek("10.0.0.2", channel).ok).toBe(true);
    s.advance(60_000);
    expect(s.relay.peek("10.0.0.2", channel)).toEqual({ ok: false, error: "code_invalid" });
    expect(await s.next(channel, hostToken)).toEqual({ type: "expired" });
  });

  it("goes back to waiting when msg2 does not come within 60 s, without a failure", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const joined = s.join(channel);
    if (!joined.ok) throw new Error();
    s.advance(59_000);
    expect(s.relay.peek("10.0.0.3", channel)).toMatchObject({ value: { busy: true } });
    s.advance(1_000);
    expect(s.relay.peek("10.0.0.3", channel)).toMatchObject({ value: { busy: false } });
    expect(s.relay.status(channel)?.failures).toBe(0);
    // The guest gets its last word once, then its token is void.
    expect(await s.next(channel, joined.value.guestToken)).toEqual({ type: "reset" });
    expect(await s.next(channel, joined.value.guestToken)).toEqual({ type: "closed" });
    expect(s.relay.send(channel, joined.value.guestToken, "msg3", "x")).toBe("wrong_state");
    // The host was away: the msg1 of a guest who is gone is not handed to it any more.
    expect(await s.next(channel, hostToken)).toEqual({ type: "reset" });
    expect(s.relay.send(channel, hostToken, "msg2", "m2", 1)).toBe("wrong_state");
  });

  it("keeps the late msg2 of a frozen host from the next guest", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    expect(s.join(channel).ok).toBe(true);
    // The host read msg1 and froze before it could answer.
    expect(await s.next(channel, hostToken)).toEqual({ type: "msg1", data: "m1", attempt: 1 });
    s.advance(PAIR_LIMITS.msg2Ms);
    expect(await s.next(channel, hostToken)).toEqual({ type: "reset" });
    const second = s.join(channel, "10.0.0.3", { msg1: "n1" });
    if (!second.ok) throw new Error(second.error);
    // The answer to the first guest arrives late, the second guest never sees it.
    expect(s.relay.send(channel, hostToken, "msg2", "old", 1)).toBe("wrong_state");
    expect(s.relay.send(channel, hostToken, "drop", undefined, 1)).toBe("wrong_state");
    expect(await s.next(channel, hostToken)).toEqual({ type: "msg1", data: "n1", attempt: 2 });
    expect(s.relay.send(channel, hostToken, "msg2", "new", 2)).toBeNull();
    expect(await s.next(channel, second.value.guestToken)).toEqual({ type: "msg2", data: "new" });
  });

  it("lets the host drop an unusable msg1 without a failure, and books a failed join", async () => {
    const s = setup({ failedJoinsPerIp: { max: 2, windowMs: 3_600_000, blockMs: 600_000 } });
    const { channel, hostToken } = s.open();
    expect(s.relay.send(channel, hostToken, "drop", undefined, 1)).toBe("wrong_state");
    for (let i = 0; i < 2; i++) {
      const joined = s.join(channel);
      if (!joined.ok) throw new Error(joined.error);
      expect(await s.next(channel, hostToken)).toMatchObject({ type: "msg1", attempt: i + 1 });
      expect(s.relay.send(channel, hostToken, "drop", undefined, i + 1)).toBeNull();
      expect(await s.next(channel, joined.value.guestToken)).toEqual({ type: "failed" });
      expect(await s.next(channel, hostToken)).toEqual({ type: "reset" });
      expect(s.relay.peek("10.0.0.3", channel)).toMatchObject({ value: { busy: false } });
    }
    expect(s.relay.status(channel)?.failures).toBe(0);
    // Two dropped joins from the same IP block it, another IP still joins.
    expect(s.join(channel)).toEqual({ ok: false, error: "rate_limited" });
    expect(s.join(channel, "10.0.0.5").ok).toBe(true);
    expect(s.relay.send(channel, hostToken, "msg2", "m2", 3)).toBeNull();
    expect(s.relay.send(channel, hostToken, "drop", undefined, 3)).toBe("wrong_state");
  });

  it("goes back to waiting when msg3 does not come within 10 s, and books a failed join", () => {
    const s = setup({ failedJoinsPerIp: { max: 2, windowMs: 3_600_000, blockMs: 600_000 } });
    const { channel, hostToken } = s.open();
    for (let i = 0; i < 2; i++) {
      expect(s.join(channel).ok).toBe(true);
      expect(s.relay.send(channel, hostToken, "msg2", "m2", i + 1)).toBeNull();
      s.advance(10_000);
    }
    // Two expired handshakes from the same IP block it.
    expect(s.join(channel)).toEqual({ ok: false, error: "rate_limited" });
    expect(s.join(channel, "10.0.0.5").ok).toBe(true);
  });

  it("closes when the person does not confirm within two minutes", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const guest = await toConfirming(s, channel, hostToken);
    s.advance(2 * 60_000);
    expect(s.relay.send(channel, hostToken, "sealed", "s")).toBe("wrong_state");
    expect(await s.next(channel, guest)).toEqual({ type: "rejected" });
  });

  it("closes every channel after fifteen minutes", () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    for (let i = 0; i < 3; i++) {
      s.advance(4 * 60_000);
      s.relay.send(channel, hostToken, "rotate", SID2);
    }
    s.advance(3 * 60_000);
    expect(s.relay.peek("10.0.0.2", channel)).toEqual({ ok: false, error: "code_invalid" });
  });

  it("answers a long poll with none when nothing happens, and a second poll replaces the first", async () => {
    const s = setup();
    const { channel, hostToken } = s.open();
    const first = s.relay.wait(channel, hostToken);
    const second = s.relay.wait(channel, hostToken);
    expect(await first).toEqual({ type: "none" });
    expect(await second).toEqual({ type: "none" });
  });

  it("keeps an event for the next poll when the device went away mid-poll", async () => {
    const s = setup({ waitMs: 10_000 });
    const { channel, hostToken } = s.open();
    const abort = new AbortController();
    const pending = s.relay.wait(channel, hostToken, abort.signal);
    abort.abort();
    expect(await pending).toEqual({ type: "none" });
    s.join(channel);
    expect(await s.relay.wait(channel, hostToken)).toEqual({
      type: "msg1",
      data: "m1",
      attempt: 1,
    });
  });
});

describe("pair relay numbers held per network", () => {
  it("counts numbers in drain time and cooldown against the network that held them", () => {
    const s = setup({ maxHeldPerNet: 4 });
    // Open and cancel at once, each from another /64 of one /48: the numbers stay held.
    for (let i = 0; i < 4; i++) {
      const { channel, hostToken } = s.open(`2001:db8:1:${i}::/64`);
      expect(s.relay.send(channel, hostToken, "cancel")).toBeNull();
    }
    expect(s.relay.create("2001:db8:1:9::/64", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    s.advance(PAIR_LIMITS.drainMs);
    expect(s.relay.create("2001:db8:1:9::/64", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    // Another network is not affected.
    expect(s.open("2001:db8:2:1::/64").channel).toBeGreaterThan(0);
    s.advance(PAIR_LIMITS.cooldownMs);
    expect(s.open("2001:db8:1:9::/64").channel).toBeGreaterThan(0);
  });

  it("cannot use up every number by opening and cancelling from one /48", () => {
    const s = setup();
    let refused = 0;
    // Eight creates a second for ten minutes, each from a fresh /64, as in audit run-8.
    for (let i = 0; i < 4800; i++) {
      const r = s.relay.create(`2001:db8:1:${(i % 4096).toString(16)}::/64`, {
        suite: 1,
        sid: SID,
        origin: ORIGIN,
      });
      if (r.ok) s.relay.send(r.value.channel, r.value.hostToken, "cancel");
      else refused++;
      if (i % 8 === 7) s.advance(1000);
    }
    expect(refused).toBeGreaterThan(4000);
    // Somebody else still gets a channel.
    expect(s.open("198.51.100.7").channel).toBeGreaterThan(0);
  });

  it("limits new channels per network", () => {
    const s = setup({ maxHeldPerNet: 1000 });
    for (let i = 0; i < PAIR_LIMITS.createPerNet.max; i++) s.open(`10.1.1.${i + 1}`);
    expect(s.relay.create("10.1.1.200", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(s.open("10.1.2.1").channel).toBeGreaterThan(0);
  });
});

describe("pair relay channel length", () => {
  it("derives the numbers and limits from the digits of the channel", () => {
    expect(pairLimitsFor(2)).toEqual({ maxChannel: 99, maxOpenGlobal: 79, maxHeldPerNet: 10 });
    expect(pairLimitsFor(3)).toEqual({ maxChannel: 999, maxOpenGlobal: 799, maxHeldPerNet: 30 });
    expect(pairLimitsFor(5).maxChannel).toBe(99_999);
    expect(() => pairLimitsFor(1)).toThrow();
    expect(() => pairLimitsFor(6)).toThrow();
  });

  it("hands out numbers up to 99 with two digits and then reports full", () => {
    const relay = createPairRelay({
      channelDigits: 2,
      limits: { maxOpenGlobal: 1000, maxOpenPerIp: 1000, maxHeldPerNet: 1000 },
    });
    expect(relay.channelDigits).toBe(2);
    const numbers: number[] = [];
    for (let i = 0; i < 99; i++) {
      const r = relay.create(`10.${i}.0.1`, { suite: 1, sid: SID, origin: ORIGIN });
      if (!r.ok) throw new Error(r.error);
      numbers.push(r.value.channel);
    }
    expect(Math.max(...numbers)).toBe(99);
    expect(relay.create("10.200.0.1", { suite: 1, sid: SID, origin: ORIGIN })).toEqual({
      ok: false,
      error: "full",
    });
  });
});
