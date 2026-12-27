/** Device pairing for the screens, on top of the flow in @skysend/transfer. */
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { parsePairCode, type PairDevice } from "@skysend/crypto";
import {
  PairingError,
  receivePairedLink,
  startPairSender,
  type PairFailure,
  type PairSender,
  type PairSenderEnd,
} from "@skysend/transfer";
import { formatCodeInput } from "@web/pair-code-input";
import { apiFor } from "./api";
import { record } from "./diagnostics";
import { noted } from "./problems";

/** The label has no entry for the app yet, so the other device only names the system. */
const thisDevice: PairDevice = {
  browser: "other",
  system: Platform.OS === "ios" ? "ios" : "android",
};

export type PairSenderView =
  | { phase: "starting" }
  | { phase: "code"; code: string; expiresAt: number; connecting: boolean }
  | { phase: "confirm"; device: PairDevice; confirmBy: number }
  | { phase: "sending" }
  | { phase: "end"; end: PairSenderEnd };

/** Hands a link to another device: shows codes and asks before it sends. Leaving cancels it. */
export function usePairSender(server: string, link: string) {
  const [view, setView] = useState<PairSenderView>({ phase: "starting" });
  const [failures, setFailures] = useState(0);
  const [run, setRun] = useState(0);
  const sender = useRef<PairSender | null>(null);

  useEffect(() => {
    let stopped = false;
    import("./pair-kem")
      .then(({ pairKem }) => {
        if (stopped) return;
        sender.current = startPairSender({
          api: apiFor(server),
          kem: pairKem,
          origin: server,
          link,
          events: {
            onCode: (code, expiresAt) =>
              setView({ phase: "code", code, expiresAt, connecting: false }),
            onConnecting: () =>
              setView((v) => (v.phase === "code" ? { ...v, connecting: true } : v)),
            onIdle: () => setView((v) => (v.phase === "code" ? { ...v, connecting: false } : v)),
            onFailedAttempt: setFailures,
            onConfirm: (device, confirmBy) => setView({ phase: "confirm", device, confirmBy }),
            onSending: () => setView({ phase: "sending" }),
            onEnd(end) {
              const result = end === "sent" ? "done" : end === "cancelled" ? end : "failed";
              record({ event: "action", action: "pair-send", result });
              setView({ phase: "end", end });
            },
          },
        });
      })
      .catch(() => {
        if (!stopped) setView({ phase: "end", end: "unavailable" });
      });
    return () => {
      stopped = true;
      void sender.current?.cancel();
      sender.current = null;
    };
  }, [server, link, run]);

  return {
    view,
    failures,
    confirm: () => void sender.current?.confirm(),
    reject: () => void sender.current?.reject(),
    newCode: () => void sender.current?.newCode(),
    restart: () => {
      setView({ phase: "starting" });
      setFailures(0);
      setRun((n) => n + 1);
    },
  };
}

/** Why the code field shows a message: a local check, or how the last attempt ended. */
export type PairReceiveProblem = "incomplete" | "too_long" | "checksum" | "invalid" | PairFailure;

export type PairReceiveState =
  | { phase: "enter"; problem: PairReceiveProblem | null; expectedOrigin?: string }
  | { phase: "connecting"; code: string }
  | { phase: "confirming"; code: string }
  | { phase: "received"; link: string };

/** Receives a link by the code of another device. It never opens the link. */
export function usePairReceiver(server: string, channelDigits: number) {
  const [state, setState] = useState<PairReceiveState>({ phase: "enter", problem: null });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const reset = () => {
    running.current?.abort();
    setState({ phase: "enter", problem: null });
  };
  const submit = async (input: string) => {
    // Checked here first, so a typo costs no attempt.
    const parsed = parsePairCode(input, channelDigits);
    if (!parsed.ok) {
      setState({ phase: "enter", problem: parsed.error });
      return;
    }
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    const code = formatCodeInput(input, channelDigits);
    setState({ phase: "connecting", code });
    try {
      const { pairKem } = await import("./pair-kem");
      const link = await noted("pair-receive", () =>
        receivePairedLink({
          api: apiFor(server),
          kem: pairKem,
          origin: server,
          code: parsed,
          device: thisDevice,
          signal: controller.signal,
          onStatus: (phase) => {
            if (!controller.signal.aborted) setState({ phase, code });
          },
        }),
      );
      if (!controller.signal.aborted) setState({ phase: "received", link });
    } catch (err) {
      if (controller.signal.aborted) return;
      const failure = err instanceof PairingError ? err : null;
      setState({
        phase: "enter",
        problem: failure?.reason ?? "unavailable",
        expectedOrigin: failure?.expectedOrigin,
      });
    }
  };
  return { state, submit, reset };
}
