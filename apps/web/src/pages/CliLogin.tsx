import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Smartphone, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LinkGone } from "@/components/LinkGone";
import { confirmCliLogin, describeCliLogin, type CliLogin } from "@/lib/api";

/** Reads the code once and takes it out of the address bar and the history at once. */
function takeCode(): string {
  const code = window.location.hash.slice(1);
  window.history.replaceState(window.history.state, "", window.location.pathname);
  return code;
}

type Phase = "loading" | "ask" | "sending" | "allowed" | "refused" | "gone";

/**
 * Where a login ends that `skysend auth login` or the mobile app started: the user allows the
 * client that waits on this device, or refuses it. Any web page can start such a login, so the
 * session goes to the client only after a click here (GHSA-8m5x-35mm-7jmw).
 */
export function CliLoginPage() {
  const { t } = useTranslation();
  const [code] = useState(takeCode);
  const [login, setLogin] = useState<CliLogin | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [back, setBack] = useState<string | null>(null);
  const isApp = login?.client === "app";

  useEffect(() => {
    describeCliLogin(code)
      .then((found) => {
        setLogin(found);
        setPhase(found ? "ask" : "gone");
      })
      .catch(() => setPhase("gone"));
  }, [code]);

  const decide = async (allow: boolean) => {
    setPhase("sending");
    try {
      const redirect = await confirmCliLogin(code, allow);
      setPhase(allow ? "allowed" : "refused");
      if (!redirect) return;
      // The browser may not open the app by itself, so the page offers it as a link as well.
      if (isApp) setBack(redirect);
      window.location.href = redirect;
    } catch {
      setPhase("gone");
    }
  };

  if (phase === "loading") {
    return (
      <div className="mx-auto max-w-md space-y-4 py-14" aria-busy="true">
        <Skeleton className="h-10 w-2/3 rounded-xl" />
        <Skeleton className="h-32 w-full rounded-[28px]" />
      </div>
    );
  }
  if (phase === "gone") {
    return (
      <LinkGone icon={CircleX} title={t("cliLogin.goneTitle")} text={t("cliLogin.goneText")} />
    );
  }
  if (phase === "allowed" || phase === "refused") {
    const Icon = phase === "allowed" ? CircleCheck : CircleX;
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-14 text-center sm:py-20">
        <Icon className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-2xl font-semibold tracking-tight">
          {t(phase === "allowed" ? "cliLogin.allowedTitle" : "cliLogin.refusedTitle")}
        </h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground">
          {isApp
            ? t(phase === "allowed" ? "cliLogin.appAllowedText" : "cliLogin.appRefusedText")
            : t(phase === "allowed" ? "cliLogin.allowedText" : "cliLogin.refusedText")}
        </p>
        {back && (
          <Button asChild>
            <a href={back}>{t("cliLogin.openApp")}</a>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-5 py-14 text-center sm:py-20">
      <span className="flex h-16 w-16 items-center justify-center rounded-[22px] border border-border bg-card text-muted-foreground shadow-chip">
        {isApp ? <Smartphone className="h-7 w-7" /> : <SquareTerminal className="h-7 w-7" />}
      </span>
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t(isApp ? "cliLogin.appTitle" : "cliLogin.title")}
        </h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground">
          {t(isApp ? "cliLogin.appText" : "cliLogin.text", {
            account: login?.email ? `${login.name} (${login.email})` : (login?.name ?? ""),
            port: login?.port ?? "",
          })}
        </p>
        <p className="text-[15px] font-medium leading-relaxed">
          {t(isApp ? "cliLogin.appWarning" : "cliLogin.warning")}
        </p>
      </div>
      <div className="flex gap-3">
        <Button variant="outline" disabled={phase === "sending"} onClick={() => void decide(false)}>
          {t("cliLogin.refuse")}
        </Button>
        <Button disabled={phase === "sending"} onClick={() => void decide(true)}>
          {t("cliLogin.allow")}
        </Button>
      </div>
    </div>
  );
}
