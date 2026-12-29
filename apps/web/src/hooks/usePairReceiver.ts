import { useCallback, useEffect, useRef, useState } from "react";
import { parsePairCode } from "@skysend/crypto";
import {
  deviceFromUserAgent,
  PairingError,
  receivePairedLink,
  type PairFailure,
} from "@skysend/transfer";
import { pairingApi } from "@/lib/api";
import { formatCodeInput } from "@/lib/pair-code-input";

/** Why the code field shows a message: a local check, or how the last attempt ended. */
export type PairReceiveProblem = "incomplete" | "too_long" | "checksum" | "invalid" | PairFailure;

export type PairReceiveState =
  | { phase: "enter"; problem: PairReceiveProblem | null; expectedOrigin?: string }
  | { phase: "connecting" | "confirming"; code: string }
  | { phase: "received"; link: string };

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
