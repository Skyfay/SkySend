import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Copy, Download, Smartphone, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { buildShareLink } from "@skysend/transfer";
import { Button } from "@/components/ui/button";
import { useServerConfig } from "@/hooks/useServerConfig";
import { copyText } from "@/lib/clipboard";
import { appAddress, appDownload, appPlatform, rememberTry, triedApp } from "@/lib/open-in-app";

/** A page that is still in front after this time was not left for the app. */
const WAIT_MS = 1500;

interface OpenInAppProps {
  type: "file" | "note";
  id: string;
  secret: string;
}

/**
 * Hands a share to the mobile app, on phones and tablets only. A page cannot know whether the app
 * is there, so it offers the ways around it once a tap led nowhere.
 */
export function OpenInApp({ type, id, secret }: OpenInAppProps) {
  const { t } = useTranslation();
  const { config } = useServerConfig();
  const [platform] = useState(() => appPlatform(navigator));
  const [stayed, setStayed] = useState(triedApp);
  const stopWaiting = useRef(() => {});
  useEffect(() => () => stopWaiting.current(), []);

  if (!platform || !config?.appButton) return null;
  const link = buildShareLink(window.location.origin, type, id, secret);

  const waitForApp = () => {
    rememberTry();
    stopWaiting.current();
    const timer = setTimeout(() => {
      stopWaiting.current();
      setStayed(true);
    }, WAIT_MS);
    const left = () => document.hidden && stopWaiting.current();
    document.addEventListener("visibilitychange", left);
    stopWaiting.current = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", left);
    };
  };

  return (
    <div className="space-y-3">
      <Button asChild variant="outline" size="lg" className="w-full">
        <a href={appAddress(link, platform)} onClick={waitForApp}>
          <Smartphone className="text-primary-text" />
          {t("openInApp.button")}
        </a>
      </Button>
      {stayed && (
        <div className="overflow-hidden rounded-[20px] bg-well" role="status">
          <div className="px-3.5 pb-2 pt-3">
            <p className="text-sm font-semibold">{t("openInApp.helpTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("openInApp.helpText")}</p>
          </div>
          <a
            href={appDownload(platform)}
            target="_blank"
            rel="noopener noreferrer"
            className={HELP_ROW}
          >
            <HelpRow icon={Download} title={t("openInApp.get")}>
              {t("openInApp.getText")}
            </HelpRow>
          </a>
          <button
            type="button"
            className={HELP_ROW}
            onClick={() => void copyText(link).then(() => toast.success(t("common.copied")))}
          >
            <HelpRow icon={Copy} title={t("openInApp.copy")}>
              {t("openInApp.copyText")}
            </HelpRow>
          </button>
        </div>
      )}
    </div>
  );
}

const HELP_ROW =
  "flex min-h-14 w-full cursor-pointer items-center gap-3 border-t border-border px-3.5 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

function HelpRow({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <>
      <Icon className="h-5 w-5 shrink-0 text-primary-text" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{children}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
    </>
  );
}
