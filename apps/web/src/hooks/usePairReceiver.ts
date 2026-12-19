import { useCallback, useEffect, useRef, useState } from "react";
import { PAIR_CHANNEL_DIGITS, pairCodeDigits, parsePairCode } from "@skysend/crypto";
import {
  deviceFromUserAgent,
  PairingError,
  receivePairedLink,
  type PairFailure,
} from "@skysend/transfer";
import { pairingApi } from "@/lib/api";

/** Why the code field shows a message: a local check, or how the last attempt ended. */
export type PairReceiveProblem = "incomplete" | "too_long" | "checksum" | "invalid" | PairFailure;

export type PairReceiveState =
  | { phase: "enter"; problem: PairReceiveProblem | null; expectedOrigin?: string }
  | { phase: "connecting" | "confirming"; code: string }
  | { phase: "received"; link: string };

/**
 * Formats what was typed as `CCC-PPPP-PPPK` while it is typed. Every code of an instance has
 * the same length, its channel `channelDigits` long (from /api/config), so the hyphens always
 * go at the same places. A missing digit leaves the code incomplete and an extra one stays in
 * the last group, so neither moves the code into another channel. A few digits past a code are
 * kept, so one typed twice is seen and not cut off.
 */
export function formatCodeInput(
  value: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): string {
  const max = pairCodeDigits(channelDigits) + 4;
  const digits = value.normalize("NFKC").replace(/\D/g, "").slice(0, max);
  const split = channelDigits + 4;
  return [digits.slice(0, channelDigits), digits.slice(channelDigits, split), digits.slice(split)]
    .filter(Boolean)
    .join("-");
}

/**
 * The field's next value. Typing stops at the code length of the instance: one more digit
 * typed into a full field is not taken. Several digits at once (a paste, autofill) keep their
 * extra digits, so the field says "too long" instead of quietly cutting them into another code.
 */
export function nextCodeInput(
  previous: string,
  value: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): string {
  const next = formatCodeInput(value, channelDigits);
  const digits = (s: string) => s.replace(/\D/g, "");
  const [was, now] = [digits(previous), digits(next)];
  // One digit typed into what was there, wherever the cursor stood. Replacing the whole field
  // with a longer code (a paste over it) is not that.
  const typedOne =
    now.length === was.length + 1 &&
    [...now].some((_, i) => now.slice(0, i) + now.slice(i + 1) === was);
  return typedOne && now.length > pairCodeDigits(channelDigits) ? previous : next;
}

/**
 * The receiving side of device pairing (B): checks the code locally first, so a typo costs no
 * attempt, then runs one attempt. Never opens the link it receives.
 */
export function usePairReceiver() {
  const [state, setState] = useState<PairReceiveState>({ phase: "enter", problem: null });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const submit = useCallback(async (input: string, channelDigits: number) => {
    const parsed = parsePairCode(input, channelDigits);
    if (!parsed.ok) {
      const problem =
        parsed.error === "checksum" || parsed.error === "invalid" || parsed.error === "too_long"
          ? parsed.error
          : "incomplete";
      setState({ phase: "enter", problem });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const code = formatCodeInput(input, channelDigits);
    setState({ phase: "connecting", code });
    try {
      const { pairKem } = await import("@/lib/pair-kem");
      const link = await receivePairedLink({
        api: pairingApi,
        kem: pairKem,
        origin: window.location.origin,
        code: parsed,
        device: deviceFromUserAgent(navigator.userAgent),
        signal: controller.signal,
        onStatus: (status) => setState({ phase: status, code }),
      });
      setState({ phase: "received", link });
    } catch (error) {
      if (controller.signal.aborted) return;
      const problem = error instanceof PairingError ? error.reason : "unavailable";
      const expectedOrigin = error instanceof PairingError ? error.expectedOrigin : undefined;
      setState({ phase: "enter", problem, expectedOrigin });
    }
  }, []);

  const cancel = useCallback(() => {
    abort.current?.abort();
    setState({ phase: "enter", problem: null });
  }, []);

  return { state, submit, cancel };
}
