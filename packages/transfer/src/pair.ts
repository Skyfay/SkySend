/**
 * Device pairing (issue #132), the flow on top of the PAKE in @skysend/crypto and the relay
 * routes of the server: the sending device shows a code like 007-8173-5091 and the receiving one
 * types it, then gets the share link, end-to-end encrypted. Shared by the web app and the CLI.
 *
 * ML-KEM-1024 is handed in (`kem`), like the fetch of the API client, so this package keeps to
 * standard APIs. The secret digits of the code never leave the two devices.
 */

import {
  formatPairCode,
  fromBase64url,
  generatePairSecret,
  generatePairSid,
  openPairedLink,
  PAIR_SUITE,
  receiverFinish,
  receiverStart,
  sealPairedLink,
  senderRespond,
  senderVerify,
  toBase64url,
  type MlKem1024,
  type PairDevice,
  type PairKeys,
  type PairParams,
  type SenderState,
} from "@skysend/crypto";
import { ApiError, type ApiClient } from "./api.js";

/** Why a pairing ended on the receiving device, for the message a person reads. */
export type PairFailure =
  /** No open channel with this number (expired, closed or mistyped). */
  | "code_invalid"
  /** Someone else is connecting to this channel right now. */
  | "busy"
  /** The sender showed a new code before this one was used. */
  | "new_code"
  /** The code did not match. */
  | "wrong_code"
  /** The person on the sending device said no. */
  | "rejected"
  /** A deadline passed. */
  | "expired"
  /** The other device did not answer in time, the code still works. */
  | "timeout"
  /** The sending device opened another address of the instance (`expectedOrigin`). */
  | "origin_mismatch"
  /** The other device runs another version of the app. */
  | "suite_mismatch"
  /** Too many tries from this network. */
  | "rate_limited"
  /** What arrived is not a share link of this instance. */
  | "invalid_link"
  /** The instance has pairing off, or the connection failed. */
  | "unavailable";

export class PairingError extends Error {
  constructor(
    public readonly reason: PairFailure,
    /** For `origin_mismatch`: the origin the sending device uses. */
    public readonly expectedOrigin?: string,
  ) {
    super(`Pairing failed: ${reason}`);
    this.name = "PairingError";
  }
}

const b64 = (bytes: Uint8Array) => toBase64url(bytes);
const bytes = (text: string | undefined) => fromBase64url(text ?? "");

/** A long poll the server holds longer than its 25 seconds is cut and polled again. */
const POLL_TIMEOUT_MS = 35_000;
/** Waits between two long polls after a network error, the last one repeats. */
const RETRY_MS = [1_000, 2_000, 4_000, 8_000];
/**
 * How long the sealed link is sent again after errors. The relay keeps a sealed nobody picked
 * up for 150 seconds and answers a repeated one as delivered for 150 seconds after the pickup.
 */
const SEALED_RETRY_MS = 120_000;

/** Waits, or less when the signal aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * One long poll, cut after POLL_TIMEOUT_MS or when `outer` aborts. Its own controller instead
 * of `AbortSignal.any`, which Safari only has since 17.4.
 */
async function poll<T>(wait: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal): Promise<T> {
  const cut = new AbortController();
  const stop = () => cut.abort();
  if (outer?.aborted) stop();
  outer?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, POLL_TIMEOUT_MS);
  try {
    return await wait(cut.signal);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}

/**
 * Whether this runtime has X25519 in Web Crypto, which the handshake needs. Older browsers
 * (Chrome before 133, Firefox ESR 128) lack it.
 */
export async function pairingSupported(): Promise<boolean> {
  try {
    await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]);
    return true;
  } catch {
    return false;
  }
}

/** 403 and 404: the channel or this device's place in it is gone. */
function isGone(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

/**
 * Whether a link is something pairing may hand over: a file or note link of the same instance,
 * with a key in the fragment. The receiving device checks every link it gets.
 */
export function isPairableLink(link: string, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  return (
    url.origin === origin &&
    /^\/(file|note)\/[A-Za-z0-9-]{1,64}$/.test(url.pathname) &&
    url.search === "" &&
    url.hash.length > 1 &&
    !url.username &&
    !url.password
  );
}

/** The browser and system a user agent claims, for the label the sending device shows. */
export function deviceFromUserAgent(ua: string): PairDevice {
  const browser: PairDevice["browser"] = /Edg(e|A|iOS)?\//.test(ua)
    ? "edge"
    : /Firefox\/|FxiOS\//.test(ua)
      ? "firefox"
      : /Chrome\/|CriOS\/|Chromium\//.test(ua)
        ? "chrome"
        : /Safari\//.test(ua)
          ? "safari"
          : "other";
  const system: PairDevice["system"] = /iPhone|iPad|iPod/.test(ua)
    ? "ios"
    : /Android/.test(ua)
      ? "android"
      : /Windows/.test(ua)
        ? "windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macos"
          : /Linux|X11|CrOS/.test(ua)
            ? "linux"
            : "other";
  return { browser, system };
}

function failureOf(error: unknown): PairFailure {
  if (error instanceof PairingError) return error.reason;
  if (error instanceof ApiError) {
    switch (error.message) {
      case "code_invalid":
        return "code_invalid";
      case "busy":
        return "busy";
      case "stale":
        return "new_code";
      case "suite_mismatch":
        return "suite_mismatch";
      case "origin_mismatch":
        return "origin_mismatch";
      case "rate_limited":
        return "rate_limited";
    }
    if (error.status === 429) return "rate_limited";
    if (error.status === 404) return "unavailable";
  }
  return "unavailable";
}

// ── Receiving device (B) ───────────────────────────────────────────────────

export interface ReceiveOptions {
  api: ApiClient;
  kem: MlKem1024;
  /** The origin of the instance as this device sees it. */
  origin: string;
  /** From `parsePairCode`, which already caught typos. */
  code: { channel: number; secret: string };
  /** What this device says it is. */
  device: PairDevice;
  signal?: AbortSignal;
  /** Progress for the screen: connecting, then waiting for the person on the other device. */
  onStatus?: (status: "connecting" | "confirming") => void;
  now?: () => number;
}

/**
 * Receives a share link. Resolves with a link that `isPairableLink` accepted, never opens it.
 * Throws `PairingError`. One call is one attempt: it never retries a code on its own.
 */
export async function receivePairedLink(options: ReceiveOptions): Promise<string> {
  const { api, code, signal } = options;
  const now = options.now ?? Date.now;
  try {
    options.onStatus?.("connecting");
    const peek = await api.pairPeek(code.channel);
    // The suite is checked, never taken from the server (downgrade, design 4.7).
    if (peek.suite !== PAIR_SUITE) throw new PairingError("suite_mismatch");
    if (peek.origin !== options.origin) {
      throw new PairingError("origin_mismatch", peek.origin);
    }
    if (peek.busy) throw new PairingError("busy");

    const params: PairParams = {
      kem: options.kem,
      secret: code.secret,
      origin: options.origin,
      channel: code.channel,
      sid: bytes(peek.sid),
    };
    const start = await receiverStart(params);
    const token = await api.pairJoin({
      channel: code.channel,
      sid: peek.sid,
      suite: PAIR_SUITE,
      origin: options.origin,
      msg1: b64(start.msg1),
    });

    let keys: PairKeys | null = null;
    let retries = 0;
    let lastHeard = now();
    for (;;) {
      signal?.throwIfAborted();
      let event: Awaited<ReturnType<typeof api.pairWait>>;
      try {
        event = await poll((cut) => api.pairWait(code.channel, token, cut), signal);
        retries = 0;
        lastHeard = now();
      } catch (error) {
        signal?.throwIfAborted();
        // Offline for a moment or a sleeping screen: the relay keeps the queue, poll again
        // until its own deadline for this step (msg2, or the person's decision) has passed.
        const patience = keys ? PAIR_CONFIRM_MS + 30_000 : 90_000;
        if (isGone(error) || now() - lastHeard > patience) throw error;
        await pause(RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)]!, signal);
        continue;
      }
      if (event.type === "none") continue;
      if (event.type === "msg2" && !keys) {
        const done = await receiverFinish(start.state, bytes(event.data), options.device);
        keys = done.keys;
        await api
          .pairSend(code.channel, token, { type: "msg3", data: b64(done.message) })
          .catch((error: unknown) => {
            // Maybe only the answer got lost and the relay has msg3. The next event tells: the
            // link, a decision, or a reset after the relay's 10 seconds for msg3.
            if (isGone(error)) throw error;
          });
        options.onStatus?.("confirming");
        continue;
      }
      if (event.type === "sealed" && keys) {
        const link = await openPairedLink(keys, bytes(event.data)).catch(() => {
          throw new PairingError("invalid_link");
        });
        if (!isPairableLink(link, options.origin)) throw new PairingError("invalid_link");
        // The parsed form: the URL parser encodes control characters in the fragment and drops
        // tabs and line breaks, which the string the sender sealed may still carry.
        return new URL(link).href;
      }
      if (event.type === "failed") throw new PairingError("wrong_code");
      if (event.type === "rejected") throw new PairingError("rejected");
      if (event.type === "expired") throw new PairingError("expired");
      // The relay gave up on this attempt (the sending page may have been frozen), not on the code.
      // After msg3 an honest relay never resets: the code was tested, so never invite a retry.
      if (event.type === "reset") throw new PairingError(keys ? "unavailable" : "timeout");
      // closed, or a message out of order: the attempt is over.
      throw new PairingError(event.type === "closed" ? "expired" : "unavailable");
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new PairingError(failureOf(error), (error as PairingError).expectedOrigin);
  }
}

// ── Sending device (A) ─────────────────────────────────────────────────────

export type PairSenderEnd =
  "sent" | "rejected" | "expired" | "too_many_failures" | "cancelled" | "unavailable";

export interface PairSenderEvents {
  /** A code to show, at the start and after every new code. */
  onCode(code: string, expiresAt: number): void;
  /** Someone joined and the handshake runs. */
  onConnecting?(): void;
  /** The handshake ended without a result (a deadline), the code stays. */
  onIdle?(): void;
  /** Somebody typed a wrong code. A new code follows through `onCode`. */
  onFailedAttempt(failures: number, maxFailures: number): void;
  /** The code was right: ask the person whether this device may have the link. */
  onConfirm(device: PairDevice, confirmBy: number): void;
  /**
   * The person allowed it and the sealed link is on its way, which may take a while on a bad
   * network. Rejecting is over: show that it is sending, not the question.
   */
  onSending?(): void;
  /** The end, whatever it was. Nothing is called after it. */
  onEnd(end: PairSenderEnd): void;
}

export interface SendOptions {
  api: ApiClient;
  kem: MlKem1024;
  origin: string;
  /** The share link to hand over. */
  link: string;
  events: PairSenderEvents;
  now?: () => number;
}

/** How long the person on the sending device has to decide. Matches the server. */
export const PAIR_CONFIRM_MS = 2 * 60_000;
/** How long a code is valid. Matches the server. */
export const PAIR_CODE_MS = 5 * 60_000;
/** Wrong codes per pairing, then it ends. Matches the server. */
export const PAIR_MAX_FAILURES = 10;
/** The longest a pairing runs, whatever happens. Matches the server. */
export const PAIR_LIFETIME_MS = 15 * 60_000;
/** From msg2 to msg3, the relay's 10 seconds and room for a slow network. */
const MSG3_WAIT_MS = 30_000;

export interface PairSender {
  /** The person allowed it: seal the link and send it. */
  confirm(): Promise<void>;
  /** The person said no. */
  reject(): Promise<void>;
  /** A fresh code while nobody is connecting. */
  newCode(): Promise<void>;
  /**
   * Ends the pairing. Safe on `pagehide`: the cancel is sent with `keepalive`. Resolves once the
   * server heard of it, or failed to, for a process that exits right after.
   */
  cancel(): Promise<void>;
}

/**
 * Opens a channel and shows codes until a device with the right code gets the link, the person
 * says no, the code expires or `cancel` is called. A wrong code rotates the secret, so every try
 * meets a fresh one. Counts the wrong codes and runs the deadlines itself, on its own clock: a
 * server that kept the channel open or the code valid for longer would get more guesses.
 */
export function startPairSender(options: SendOptions): PairSender {
  const { api, events } = options;
  const now = options.now ?? Date.now;
  const controller = new AbortController();
  let channel = 0;
  let channelDigits = 3;
  let token = "";
  let secret = "";
  let sid: Uint8Array = new Uint8Array(0);
  let expiresAt = 0;
  let endsAt = 0;
  let failures = 0;
  let pake: SenderState | null = null;
  /** Until when msg3 may answer the msg2 this device sent. */
  let pakeUntil = 0;
  let confirmed: { keys: PairKeys; until: number } | null = null;
  /** The sealed link is on its way: the loop's deadline for the decision no longer applies. */
  let sending = false;
  let ended = false;

  const params = (): PairParams => ({
    kem: options.kem,
    secret,
    origin: options.origin,
    channel,
    sid,
  });

  function end(result: PairSenderEnd): void {
    if (ended) return;
    ended = true;
    controller.abort();
    events.onEnd(result);
  }

  function showCode(): void {
    events.onCode(formatPairCode(channel, secret, channelDigits), expiresAt);
  }

  /** A fresh code deadline from now, never past the end of the whole pairing. */
  function freshDeadline(): number {
    return Math.min(now() + PAIR_CODE_MS, endsAt);
  }

  /**
   * 403 and 404 mean the channel is gone. Anything else may pass: a 409 when the relay moved on
   * (a deadline passed, which its next event tells), offline, a proxy, a 429.
   */
  function channelGone(error: unknown): boolean {
    return isGone(error);
  }

  async function wrongCode(): Promise<void> {
    pake = null;
    const nextSecret = generatePairSecret();
    const nextSid = generatePairSid();
    const answer = await api.pairFail(channel, token, b64(nextSid));
    // The own count decides. The server's could be lower, and every failure is a guess.
    failures = Math.max(failures + 1, answer.failures);
    events.onFailedAttempt(failures, PAIR_MAX_FAILURES);
    if (answer.closed) return end("too_many_failures");
    if (failures >= PAIR_MAX_FAILURES) {
      await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
      return end("too_many_failures");
    }
    secret = nextSecret;
    sid = nextSid;
    expiresAt = freshDeadline();
    showCode();
  }

  async function onEvent(type: string, data: string | undefined, attempt = 0): Promise<void> {
    if (type === "msg1") {
      // An honest relay sends no join while a handshake runs or the person decides.
      if (pake || confirmed) return;
      // A poll the relay held back may bring msg1 after the code ran out: never answer it.
      if (now() >= expiresAt || now() >= endsAt) {
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
        return end("expired");
      }
      events.onConnecting?.();
      let out: Awaited<ReturnType<typeof senderRespond>>;
      try {
        out = await senderRespond(params(), bytes(data));
      } catch {
        // Not a valid share. It tests no password, so the code stays and no attempt is used.
        // Only the guest's join is void: the relay ends it and books it as a failed join.
        await api.pairSend(channel, token, { type: "drop", attempt }).catch((error: unknown) => {
          if (channelGone(error)) throw error;
        });
        events.onIdle?.();
        return;
      }
      pake = out.state;
      pakeUntil = now() + MSG3_WAIT_MS;
      try {
        await api.pairSend(channel, token, { type: "msg2", data: b64(out.msg2), attempt });
      } catch (error) {
        if (channelGone(error)) throw error;
        // A network error, a proxy's 5xx or a 429 may have lost only the answer, with msg2 on
        // its way to the guest: keep the state for its msg3. A reset or `pakeUntil` clears it.
        if (!(error instanceof ApiError) || error.status !== 409) return;
        // The handshake deadline passed while this page was frozen: the relay went back to
        // waiting and a "reset" follows, maybe a new guest joined already. The attempt number
        // keeps this msg2 from reaching that guest. The code is still good, so keep showing it.
        pake = null;
        events.onIdle?.();
      }
    } else if (type === "msg3" && pake) {
      const state = pake;
      pake = null;
      if (now() >= pakeUntil || now() >= endsAt) {
        // Too late for the relay's deadline: an honest relay reset this attempt long ago.
        events.onIdle?.();
        return;
      }
      let message: Uint8Array;
      try {
        message = bytes(data);
      } catch {
        // No base64url: no honest relay passes that on. It counts like a wrong code.
        return wrongCode();
      }
      const verdict = await senderVerify(state, message);
      if (!verdict.ok) return wrongCode();
      // Never past the pairing's own end, so a yes in its last moments still has time to send.
      confirmed = { keys: verdict.keys, until: Math.min(now() + PAIR_CONFIRM_MS, endsAt) };
      events.onConfirm(verdict.device, confirmed.until);
    } else if (type === "reset") {
      pake = null;
      events.onIdle?.();
    } else if ((type === "expired" || type === "closed") && !sending) {
      // While the sealed link is on its way, `confirm` decides: the relay frees the channel
      // the moment the guest picked the link up, which may come before the answer to the send.
      end(confirmed ? "rejected" : "expired");
    }
  }

  async function loop(): Promise<void> {
    let retries = 0;
    while (!ended) {
      // While the sealed link is on its way, `confirm` decides how it ends.
      if (sending) return;
      // Its own countdown decides, whatever the server says.
      if (now() >= endsAt) {
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
        return end(confirmed ? "rejected" : "expired");
      }
      if (!confirmed && !pake && now() >= expiresAt) {
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
        return end("expired");
      }
      if (confirmed && !sending && now() >= confirmed.until) {
        await api.pairSend(channel, token, { type: "reject" }).catch(() => undefined);
        return end("rejected");
      }
      if (pake && now() >= pakeUntil) {
        pake = null;
        events.onIdle?.();
      }
      let event: Awaited<ReturnType<typeof api.pairWait>>;
      try {
        // Cut a poll held too long, so the own deadlines above run again in time.
        event = await poll((cut) => api.pairWait(channel, token, cut), controller.signal);
        retries = 0;
      } catch (error) {
        if (ended) return;
        if (channelGone(error)) {
          if (sending) return;
          throw error;
        }
        // Offline for a moment, a phone that slept, a proxy timeout: the channel lives on.
        await pause(RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)]!, controller.signal);
        continue;
      }
      if (ended) return;
      // The guest has the link while it is on its way: `confirm` ends it, and the relay keeps
      // answering "closed" at once, so polling on would only spin.
      if (sending && (event.type === "closed" || event.type === "expired")) return;
      if (event.type !== "none") await onEvent(event.type, event.data, event.attempt);
    }
  }

  void (async () => {
    try {
      // Checked before a channel is opened: without X25519 every guest would read "wrong code".
      if (!(await pairingSupported())) return end("unavailable");
      secret = generatePairSecret();
      sid = generatePairSid();
      const created = await api.pairCreate({
        suite: PAIR_SUITE,
        sid: b64(sid),
        origin: options.origin,
      });
      channel = created.channel;
      channelDigits = created.channelDigits;
      token = created.hostToken;
      // The own clock, not the server's timestamp: a server could stretch it, a wrong clock
      // on this device would compare it wrongly.
      endsAt = now() + PAIR_LIFETIME_MS;
      expiresAt = freshDeadline();
      if (ended) {
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
        return;
      }
      showCode();
      await loop();
    } catch {
      if (!ended && channel) {
        // Free the channel, so it does not hold one of the open slots of this address.
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
      }
      end(ended ? "cancelled" : "unavailable");
    }
  })();

  return {
    async confirm() {
      if (!confirmed || ended || sending) return;
      const { keys, until } = confirmed;
      if (now() >= until) {
        await api.pairSend(channel, token, { type: "reject" }).catch(() => undefined);
        return end("rejected");
      }
      // Never throws: a caller only starts it, and the end tells what happened.
      sending = true;
      try {
        events.onSending?.();
        const sealed = {
          type: "sealed" as const,
          data: b64(await sealPairedLink(keys, options.link)),
        };
        // Cut like a long poll, so a request that never comes back does not hold the screen.
        const send = () => poll((cut) => api.pairSend(channel, token, sealed, cut));
        const giveUpAt = now() + SEALED_RETRY_MS;
        for (let retries = 0; ; retries++) {
          try {
            await send();
            break;
          } catch (error) {
            // Offline, a 429 or a proxy's 5xx: try again, also past the decision time. The
            // relay answers a repeated sealed as done, in case only the answer got lost. A 409
            // (the relay's deadline passed), a 4xx or a gone channel ends it.
            const final = error instanceof ApiError && error.status < 500 && error.status !== 429;
            if (ended || final || now() >= giveUpAt) throw error;
            await pause(RETRY_MS[Math.min(retries, RETRY_MS.length - 1)]!, controller.signal);
            if (ended) throw error;
          }
        }
        end("sent");
      } catch {
        await api.pairSend(channel, token, { type: "cancel" }).catch(() => undefined);
        end("unavailable");
      } finally {
        sending = false;
      }
    },
    async reject() {
      // Once the link is on its way, it may already be with the other device.
      if (!confirmed || ended || sending) return;
      await api.pairSend(channel, token, { type: "reject" }).catch(() => undefined);
      end("rejected");
    },
    async newCode() {
      if (ended || !channel || pake || confirmed) return;
      // Switched before the server hears of it, so a join with the new sid finds the new secret.
      const previous = { secret, sid };
      secret = generatePairSecret();
      sid = generatePairSid();
      try {
        await api.pairRotate(channel, token, b64(sid));
        expiresAt = freshDeadline();
      } catch {
        // Someone is connecting with the old code right now. It stays until that ends.
        ({ secret, sid } = previous);
        return;
      }
      showCode();
    },
    async cancel() {
      if (ended) return;
      const sent = channel
        ? api.pairSend(channel, token, { type: "cancel" }).then(
            () => undefined,
            () => undefined,
          )
        : undefined;
      end("cancelled");
      await sent;
    },
  };
}
