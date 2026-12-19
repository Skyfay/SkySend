import { useCallback, useEffect, useRef, useState } from "react";
import { PAIR_CODE_DIGITS, parsePairCode } from "@skysend/crypto";
import {
  deviceFromUserAgent,
  PairingError,
  receivePairedLink,
  type PairFailure,
} from "@skysend/transfer";
import { pairingApi } from "@/lib/api";

/** Why the code field shows a message: a local check, or how the last attempt ended. */
export type PairReceiveProblem = "incomplete" | "checksum" | "invalid" | PairFailure;

export type PairReceiveState =
  | { phase: "enter"; problem: PairReceiveProblem | null; expectedOrigin?: string }
  | { phase: "connecting" | "confirming"; code: string }
  | { phase: "received"; link: string };

/**
 * Formats what was typed as `CCC-PPPP-PPPK` while it is typed. A code is always 11 digits with
 * a channel of three, so the hyphens always go after the third and the seventh digit, and a
 * missing digit leaves the code incomplete instead of moving it into another channel.
 */
export function formatCodeInput(value: string): string {
  const digits = value.normalize("NFKC").replace(/\D/g, "").slice(0, PAIR_CODE_DIGITS);
  return [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7)].filter(Boolean).join("-");
}

/**
 * The receiving side of device pairing (B): checks the code locally first, so a typo costs no
 * attempt, then runs one attempt. Never opens the link it receives.
 */
export function usePairReceiver() {
  const [state, setState] = useState<PairReceiveState>({ phase: "enter", problem: null });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const submit = useCallback(async (input: string) => {
    const parsed = parsePairCode(input);
    if (!parsed.ok) {
      const problem =
        parsed.error === "checksum"
          ? "checksum"
          : parsed.error === "invalid"
            ? "invalid"
            : "incomplete";
      setState({ phase: "enter", problem });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const code = formatCodeInput(input);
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
