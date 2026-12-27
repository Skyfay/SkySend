import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Loader2, Lock, MonitorSmartphone, TriangleAlert } from "lucide-react";
import { formatPairCode, PAIR_CHANNEL_DIGITS, pairCodeDigits } from "@skysend/crypto";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReceiveShell } from "@/components/ReceiveShell";
import { LinkGone } from "@/components/LinkGone";
import { SplitLink } from "@/components/SplitLink";
import { useServerConfig } from "@/hooks/useServerConfig";
import { usePairReceiver, type PairReceiveProblem } from "@/hooks/usePairReceiver";
import { nextCodeInput } from "@/lib/pair-code-input";
import { cn } from "@/lib/utils";

/** Problems the person can fix right here, shown as a warning, not an error. */
const WARNINGS = new Set<PairReceiveProblem>([
  "incomplete",
  "too_long",
  "checksum",
  "invalid",
  "expired",
  "timeout",
  "rejected",
  "busy",
  "new_code",
  "rate_limited",
]);

/**
 * Receive a share link from another device (B): the code the other device shows goes in here.
 * The link is shown with its host and opened only on a click.
 */
export function PairPage() {
  const { t } = useTranslation();
  const { config } = useServerConfig();
  const { state, submit, cancel } = usePairReceiver();
  const [input, setInput] = useState("");
  // Every code of this instance has a channel of this many digits.
  const channelDigits = config?.pairChannelDigits ?? PAIR_CHANNEL_DIGITS;
  const codeDigits = pairCodeDigits(channelDigits);
  const example = formatPairCode(7, "8173509", channelDigits);
  const [copied, setCopied] = useState(false);

  if (config && !config.pairEnabled) {
    return (
      <LinkGone icon={MonitorSmartphone} title={t("pair.offTitle")} text={t("pair.offText")} />
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(input, channelDigits);
  };

  const copy = async () => {
    if (state.phase !== "received") return;
    try {
      await navigator.clipboard.writeText(state.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API not available
    }
  };

  const digits = input.replace(/\D/g, "").length;
  // One digit too many shows at once, the button stays off until exactly a code is there.
  const problem = state.phase !== "enter" ? null : digits > codeDigits ? "too_long" : state.problem;
  const expectedHost =
    state.phase === "enter" && state.expectedOrigin ? new URL(state.expectedOrigin).host : "";

  return (
    <ReceiveShell
      title={state.phase === "received" ? t("pair.receivedTitle") : t("pair.receiveTitle")}
      text={t("pair.receiveText")}
    >
      <div className="space-y-4">
        {state.phase === "enter" && (
          <form onSubmit={onSubmit} className="space-y-3.5" noValidate>
            {problem && (
              <p
                role="alert"
                data-pair-problem={problem}
                className={cn(
                  "flex items-start gap-2.5 rounded-2xl px-3 py-2.5 text-[13px] leading-snug",
                  WARNINGS.has(problem)
                    ? "bg-warning-soft text-warning"
                    : "bg-destructive-soft text-destructive-text",
                )}
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <b>{t(`pair.problems.${problem}.title`)}</b>{" "}
                  {t(`pair.problems.${problem}.text`, {
                    host: expectedHost,
                    digits: codeDigits,
                    example,
                  })}
                </span>
              </p>
            )}
            <Label htmlFor="pair-code">{t("pair.codeLabel")}</Label>
            <Input
              id="pair-code"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              placeholder={example}
              value={input}
              onChange={(e) => setInput(nextCodeInput(input, e.target.value, channelDigits))}
              className="h-16 rounded-2xl text-center font-mono text-2xl font-semibold tracking-widest sm:text-[28px]"
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("pair.codeHelp", { digits: codeDigits })}
            </p>
            <Button type="submit" size="lg" className="w-full" disabled={digits !== codeDigits}>
              {t("pair.connect")}
            </Button>
          </form>
        )}

        {(state.phase === "connecting" || state.phase === "confirming") && (
          <div
            data-pair-status={state.phase}
            className="flex flex-col items-center gap-3 py-4 text-center"
          >
            <span className="flex h-13 w-13 items-center justify-center rounded-[18px] bg-primary-soft text-primary-text">
              <Loader2 className="h-5 w-5 animate-spin" />
            </span>
            <h2 className="text-base font-semibold">
              {t(state.phase === "confirming" ? "pair.waitTitle" : "pair.connectingTitle")}
            </h2>
            <p className="max-w-sm text-[13px] leading-relaxed text-muted-foreground">
              {t(state.phase === "confirming" ? "pair.waitText" : "pair.connectingText")}
            </p>
            <span className="rounded-lg bg-well px-2.5 py-1 font-mono text-[13px] text-muted-foreground">
              {state.code}
            </span>
            <Button variant="ghost" onClick={cancel}>
              {t("common.cancel")}
            </Button>
          </div>
        )}

        {state.phase === "received" && (
          <div data-pair-received className="space-y-3.5">
            <p className="text-[13px] text-muted-foreground">
              {t("pair.receivedFrom", { host: window.location.host })}
            </p>
            <div className="rounded-2xl border border-border bg-well px-3.5 py-2.5">
              <SplitLink link={state.link} label={t("upload.shareLink")} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild className="flex-1">
                <a href={state.link}>{t("pair.open")}</a>
              </Button>
              <Button variant="outline" onClick={copy}>
                {copied ? <Check /> : <Copy />}
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
            </div>
          </div>
        )}

        <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t("pair.receiveHint")}
        </p>
      </div>
    </ReceiveShell>
  );
}
