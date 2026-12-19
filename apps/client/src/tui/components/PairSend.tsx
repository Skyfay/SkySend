import React, { useEffect, useRef, useState } from "react";
import { Text } from "ink";
import type { PairDevice } from "@skysend/crypto";
import { isPairableLink, startPairSender, type PairSender, type PairSenderEnd } from "@skysend/transfer";
import { apiFor } from "../../lib/api.js";
import { describeDevice, senderEndText } from "../../lib/pair.js";
import { COLORS, useAccent } from "../theme.js";
import { useRoom } from "../shell.js";
import { Faint, Gap, Muted, Panel, T } from "./Frame.js";
import { Form } from "./Form.js";

type View =
  | { phase: "starting" }
  | { phase: "code"; code: string; until: string; connecting: boolean }
  | { phase: "confirm"; device: PairDevice }
  | { phase: "sending" }
  | { phase: "end"; end: PairSenderEnd };

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Sends a link to another device by a short code, the sending side of device pairing. The code
 * shows until when it is valid instead of a countdown, since no timer may render while a download
 * runs in another tab. Leaving the screen, or the tab, ends the pairing.
 */
export function PairSend({ url, active, onBack }: { url: string; active: boolean; onBack: () => void }): React.ReactElement {
  const accent = useAccent();
  const { width } = useRoom();
  const origin = new URL(url).origin;
  const pairable = isPairableLink(url, origin);
  const [view, setView] = useState<View>(pairable ? { phase: "starting" } : { phase: "end", end: "unavailable" });
  const [failures, setFailures] = useState<{ n: number; max: number } | null>(null);
  const sender = useRef<PairSender | null>(null);

  useEffect(() => {
    if (!pairable) return;
    let stopped = false;
    let current: PairSender | null = null;
    void import("../../lib/pair-kem.js").then(({ pairKem }) => {
      if (stopped) return;
      current = startPairSender({
        api: apiFor(origin),
        kem: pairKem,
        origin,
        link: url,
        events: {
          onCode: (code, expiresAt) =>
            setView({ phase: "code", code, until: clock(expiresAt), connecting: false }),
          onConnecting: () =>
            setView((v) => (v.phase === "code" ? { ...v, connecting: true } : v)),
          onIdle: () => setView((v) => (v.phase === "code" ? { ...v, connecting: false } : v)),
          onFailedAttempt: (n, max) => setFailures({ n, max }),
          onConfirm: (device) => setView({ phase: "confirm", device }),
          onSending: () => setView({ phase: "sending" }),
          onEnd: (end) => setView({ phase: "end", end }),
        },
      });
      sender.current = current;
    }).catch(() => {
      if (!stopped) setView({ phase: "end", end: "unavailable" });
    });
    return () => {
      stopped = true;
      void current?.cancel();
      sender.current = null;
    };
  }, [url, origin, pairable]);

  return (
    <Panel width={width}>
      <Gap />
      {view.phase === "starting" && (
        <>
          <T>  Making a code…</T>
          <Form rows={[]} active={active} height={1} onExit={onBack} upExits={false} exitHint="back" />
        </>
      )}
      {view.phase === "code" && (
        <>
          <T bold>  Send to another device</T>
          <Gap />
          <Text color={accent} bold>{"    "}{view.code}</Text>
          <Gap />
          <Muted>  On the other device, open {origin}/pair or run skysend receive, and enter this code.</Muted>
          <Muted>  Valid until {view.until}. You confirm here before anything is sent.</Muted>
          {view.connecting && <T>  A device is connecting…</T>}
          {failures && (
            <Text color={COLORS.danger}>  Failed attempt {failures.n} of {failures.max}. The code above is a new one.</Text>
          )}
          <Faint>  If the share has a password, it is not sent along. Tell it to the other device separately.</Faint>
          <Gap />
          <Form
            rows={[
              {
                kind: "button",
                id: "new",
                label: "New code",
                disabled: view.connecting,
                onPress: () => void sender.current?.newCode(),
              },
              { kind: "button", id: "cancel", label: "Cancel", onPress: onBack },
            ]}
            active={active}
            height={2}
            onExit={onBack}
            upExits={false}
            exitHint="cancel"
          />
        </>
      )}
      {view.phase === "confirm" && (
        <>
          <T bold>  A device wants to receive the link</T>
          <Gap />
          <T>  Claims to be <Text bold>{describeDevice(view.device)}</Text></T>
          <Muted>  It entered the right code. Only send if that is you or someone you trust.</Muted>
          <Gap />
          <Form
            rows={[
              { kind: "button", id: "send", label: "Send link", primary: true, onPress: () => void sender.current?.confirm() },
              { kind: "button", id: "reject", label: "Reject", onPress: () => void sender.current?.reject() },
            ]}
            active={active}
            height={2}
            onExit={() => void sender.current?.reject()}
            upExits={false}
            exitHint="reject"
            // An enter meant for "New code" must not send the link: like [y/N], no is the default.
            focus={{ id: "reject", n: 1 }}
          />
        </>
      )}
      {view.phase === "sending" && (
        <>
          <T bold>  Sending the link…</T>
          <Muted>  On a slow network this can take a moment. Leaving now does not take it back.</Muted>
          <Form rows={[]} active={active} height={1} onExit={onBack} upExits={false} exitHint="back" />
        </>
      )}
      {view.phase === "end" && (
        <>
          <Text color={view.end === "sent" ? accent : COLORS.danger} bold>
            {"  "}{view.end === "sent" ? "✓ " : ""}{senderEndText(view.end)}
          </Text>
          <Gap />
          <Form
            rows={[{ kind: "button", id: "back", label: "Back to the link", primary: true, onPress: onBack }]}
            active={active}
            height={1}
            onExit={onBack}
            upExits={false}
            exitHint="back"
          />
        </>
      )}
      <Gap />
    </Panel>
  );
}
