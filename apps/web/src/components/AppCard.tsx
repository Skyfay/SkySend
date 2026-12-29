import { Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";

const APP_STORE_URL = "https://apps.apple.com/app/skysend-encrypted-sharing/id6852605603";

/** The badges as Apple draws them, one per language. Apple allows no change to them. */
const BADGES = import.meta.glob<string>("../assets/app-store/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

function badgeFor(language: string): string | undefined {
  const file = (name: string) => BADGES[`../assets/app-store/${name}.svg`];
  return file(language) ?? file(language.split("-")[0] ?? "en") ?? file("en");
}

/**
 * Where to get the app. Google has no badge for an app that is still to come and forbids changes to
 * the ones it has, so Google Play gets a plain label of our own until the app is there.
 */
export function AppCard() {
  const { t, i18n } = useTranslation();
  return (
    <section className="mx-auto max-w-5xl">
      <Card className="flex flex-col items-center gap-5 px-4 py-7 text-center lg:flex-row lg:gap-7 lg:px-10 lg:py-9 lg:text-left">
        <img src="/apple-touch-icon.png" alt="" className="h-[76px] w-[76px] shrink-0 rounded-[17px]" />
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-semibold tracking-[-0.03em]">{t("how.appTitle")}</h2>
          <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{t("how.appText")}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2.5 lg:gap-3.5">
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={badgeFor(i18n.language)} alt={t("how.appStore")} className="h-12 w-auto" />
          </a>
          <span className="inline-flex h-12 items-center gap-2.5 rounded-lg border border-dashed border-input px-3 text-left text-muted-foreground">
            <Smartphone className="h-5 w-5 shrink-0" />
            <span className="flex flex-col leading-tight">
              <span className="text-[11px]">{t("how.appSoon")}</span>
              <span className="font-semibold">Google Play</span>
            </span>
          </span>
        </div>
      </Card>
      <p className="mt-3 text-center text-xs text-muted-foreground">{t("how.appCredit")}</p>
    </section>
  );
}
