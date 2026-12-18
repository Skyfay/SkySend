import { useCallback, useEffect, useRef, useState } from "react";
import { parsePairCode } from "@skysend/crypto";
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

const SEPARATOR = /[\s\-‐‑–−]/u;

/**
 * Tidies what was typed while it is typed. The first separator the person typed ends the channel
 * and stays where it is, the rest is grouped as `PPPP-PPPK`, so a missing digit is caught as
 * incomplete instead of moving the boundary into another channel. Digits without a separator
 * stay as typed, for the parser to read the last eight as the code.
 */
export function formatCodeInput(value: string): string {
  const text = value.normalize("NFKC").replace(/[^\d\s\-‐‑–−]/gu, "");
  const start = text.search(/\d/);
  if (start < 0) return "";
  const body = text.slice(start);
  const cut = body.search(SEPARATOR);
  if (cut < 0) return body.slice(0, 14);
  const channel = body.slice(0, cut).slice(0, 6);
  const rest = body.slice(cut).replace(/\D/g, "").slice(0, 8);
  if (!rest) return `${channel}-`;
  return [channel, rest.slice(0, 4), rest.slice(4)].filter(Boolean).join("-");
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
