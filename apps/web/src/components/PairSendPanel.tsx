import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import type { PairDevice } from "@skysend/crypto";
import type { PairSenderEnd } from "@skysend/transfer";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { usePairSender } from "@/hooks/usePairSender";
import { cn } from "@/lib/utils";

/** How long a code is shown, as the server gives it. Only for the bar. */
const CODE_MS = 5 * 60_000;

interface PairSendPanelProps {
  link: string;
  /** The share has a password, which does not go with the link. */
  hasPassword?: boolean;
  /** The pairing ended and the person closed it, or cancelled it. */
  onClose: () => void;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "Firefox on Linux", from the label the other device sent, in the reader's language. */
export function useDeviceName() {
  const { t } = useTranslation();
  return (device: PairDevice) =>
    t("pair.deviceOn", {
      browser: t(`pair.browsers.${device.browser}`),
      system: t(`pair.systems.${device.system}`),
    });
}

/**
 * The sending side of device pairing (A), shown below a share link: the code with its countdown,
 * the question whether a device may have the link, and how it ended.
 */
export function PairSendPanel({ link, hasPassword, onClose }: PairSendPanelProps) {
  const { t } = useTranslation();
  const now = useNow();
  const deviceName = useDeviceName();
  const pair = usePairSender(link, true);
  const [copied, setCopied] = useState(false);
  // Only the code, the link stays here. For a code read out on another screen of this device.
  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard here: the code stays readable on screen.
    }
  };
  const { view } = pair;

  const endText: Record<
    PairSenderEnd,
    { title: string; text: string; tone: "ok" | "warn" | "bad" }
  > = {
    sent: { title: t("pair.end.sentTitle"), text: t("pair.end.sentText"), tone: "ok" },
    rejected: { title: t("pair.end.rejectedTitle"), text: t("pair.end.rejectedText"), tone: "bad" },
    expired: { title: t("pair.end.expiredTitle"), text: t("pair.end.expiredText"), tone: "warn" },
    too_many_failures: {
      title: t("pair.end.closedTitle"),
      text: t("pair.end.closedText"),
      tone: "bad",
    },
    cancelled: { title: t("pair.end.cancelledTitle"), text: "", tone: "warn" },
    unavailable: {
      title: t("pair.end.unavailableTitle"),
      text: t("pair.end.unavailableText"),
      tone: "bad",
    },
  };

  return (
    <div data-pair-send className="space-y-3.5 rounded-[20px] bg-well p-4 sm:p-5">
      {view.phase === "starting" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("pair.starting")}
        </p>
      )}

      {view.phase === "code" && (
        <>
          <div className="flex items-center justify-between gap-2.5">
            <h3 className="text-sm font-semibold">{t("pair.enterOnOther")}</h3>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              {t("pair.timeLeft")}{" "}
              <b data-pair-countdown className="font-mono text-foreground">
                {clock(view.expiresAt - now)}
              </b>
            </span>
          </div>
          {pair.failures > 0 && (
            <p
              role="alert"
              data-pair-failures={pair.failures}
              className="flex items-start gap-2.5 rounded-2xl bg-warning-soft px-3 py-2.5 text-[13px] leading-snug text-warning"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t("pair.wrongAttempt")}{" "}
                <b>{t("pair.attemptCount", { n: pair.failures, max: 10 })}</b>
              </span>
            </p>
          )}
          <p
            data-pair-code={view.code}
            aria-label={t("pair.codeAria")}
            className="flex items-center justify-center gap-1 rounded-2xl bg-card px-2 py-3.5 font-mono text-[26px] font-semibold shadow-chip sm:gap-2 sm:text-[34px]"
          >
            {view.code.split("-").map((group, i) => (
              <span key={i} className="flex items-center gap-1 sm:gap-2">
                {i > 0 && <span className="font-normal text-input">-</span>}
                <span className={cn(i === 0 ? "text-muted-foreground" : "tracking-wider")}>
                  {group}
                </span>
              </span>
            ))}
          </p>
          <Progress
            value={Math.max(0, Math.min(100, ((view.expiresAt - now) / CODE_MS) * 100))}
            aria-label={t("pair.timeLeft")}
            className="h-1"
          />
          {view.connecting && (
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("pair.connecting")}
            </p>
          )}
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {t("pair.codeHint", { address: `${window.location.host}/pair` })}{" "}
            <b className="text-foreground">{t("pair.keepOpen")}</b>
          </p>
          {hasPassword && (
            <p className="flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t("pair.passwordHint")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={pair.newCode} disabled={view.connecting}>
              <RotateCw />
              {t("pair.newCode")}
            </Button>
            <Button variant="outline" onClick={() => void copyCode(view.code)}>
              {copied ? <Check /> : <Copy />}
              {copied ? t("common.copied") : t("pair.copyCode")}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          </div>
        </>
      )}

      {view.phase === "confirm" && (
        <>
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-primary-soft text-primary-text">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-[15px] font-semibold">{t("pair.confirmTitle")}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                {t("pair.claimsToBe")}{" "}
                <b data-pair-device className="text-foreground">
                  {deviceName(view.device)}
                </b>
                . {t("pair.confirmText")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={pair.confirm}>{t("pair.sendLink")}</Button>
            <Button variant="outline" onClick={pair.reject}>
              {t("pair.reject")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t("pair.autoReject", { time: clock(view.confirmBy - now) })}
            </span>
          </div>
        </>
      )}

      {view.phase === "sending" && (
        <div className="flex items-start gap-3" data-pair-sending>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-primary-soft text-primary-text">
            <Loader2 className="h-5 w-5 animate-spin" />
          </span>
          <div>
            <h3 className="text-[15px] font-semibold">{t("pair.sending")}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              {t("pair.sendingText")}
            </p>
          </div>
        </div>
      )}

      {view.phase === "end" && (
        <>
          <div className="flex items-start gap-3" data-pair-end={view.end}>
            <span
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px]",
                endText[view.end].tone === "ok" && "bg-primary-soft text-primary-text",
                endText[view.end].tone === "warn" && "bg-warning-soft text-warning",
                endText[view.end].tone === "bad" && "bg-destructive-soft text-destructive-text",
              )}
            >
              {endText[view.end].tone === "ok" ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <TriangleAlert className="h-5 w-5" />
              )}
            </span>
            <div>
              <h3 className="text-[15px] font-semibold">{endText[view.end].title}</h3>
              {endText[view.end].text && (
                <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                  {endText[view.end].text}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {view.end !== "sent" && view.end !== "rejected" && (
              <Button variant="outline" onClick={pair.restart}>
                <RotateCw />
                {t("pair.startAgain")}
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              {t("pair.done")}
            </Button>
          </div>
        </>
      )}

      {view.phase !== "end" && (
        <p className="text-xs leading-relaxed text-muted-foreground">{t("pair.secureHint")}</p>
      )}
    </div>
  );
}
