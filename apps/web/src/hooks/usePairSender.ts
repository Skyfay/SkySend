import { useCallback, useEffect, useRef, useState } from "react";
import type { PairDevice } from "@skysend/crypto";
import { startPairSender, type PairSender, type PairSenderEnd } from "@skysend/transfer";
import { pairingApi } from "@/lib/api";

export type PairSenderView =
  | { phase: "starting" }
  | { phase: "code"; code: string; expiresAt: number; connecting: boolean }
  | { phase: "confirm"; device: PairDevice; confirmBy: number }
  | { phase: "sending" }
  | { phase: "end"; end: PairSenderEnd };

/**
 * The sending side of device pairing (A) for one share link: opens a channel while `active`,
 * shows codes, asks before it sends, and cancels the channel when the page goes away.
 */
export function usePairSender(link: string, active: boolean) {
  const [view, setView] = useState<PairSenderView>({ phase: "starting" });
  const [failures, setFailures] = useState(0);
  const [run, setRun] = useState(0);
  const sender = useRef<PairSender | null>(null);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let current: PairSender | null = null;

    import("@/lib/pair-kem")
      .then(({ pairKem }) => {
        if (stopped) return;
        current = startPairSender({
          api: pairingApi,
          kem: pairKem,
          origin: window.location.origin,
          link,
          events: {
            onCode: (code, expiresAt) =>
              setView({ phase: "code", code, expiresAt, connecting: false }),
            onConnecting: () =>
              setView((v) => (v.phase === "code" ? { ...v, connecting: true } : v)),
            onIdle: () => setView((v) => (v.phase === "code" ? { ...v, connecting: false } : v)),
            onFailedAttempt: (n) => setFailures(n),
            onConfirm: (device, confirmBy) => setView({ phase: "confirm", device, confirmBy }),
            onSending: () => setView({ phase: "sending" }),
            onEnd: (end) => setView({ phase: "end", end }),
          },
        });
        sender.current = current;
      })
      .catch(() => {
        if (!stopped) setView({ phase: "end", end: "unavailable" });
      });

    // The cancel goes out with keepalive, so it reaches the server while the page unloads.
    const leave = () => void current?.cancel();
    window.addEventListener("pagehide", leave);
    return () => {
      stopped = true;
      window.removeEventListener("pagehide", leave);
      void current?.cancel();
      sender.current = null;
    };
  }, [link, active, run]);

  return {
    view,
    failures,
    confirm: useCallback(() => void sender.current?.confirm(), []),
    reject: useCallback(() => void sender.current?.reject(), []),
    newCode: useCallback(() => void sender.current?.newCode(), []),
    restart: useCallback(() => {
      setView({ phase: "starting" });
      setFailures(0);
      setRun((n) => n + 1);
    }, []),
  };
}
