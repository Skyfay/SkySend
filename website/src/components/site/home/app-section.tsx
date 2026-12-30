import Image from "next/image";
import { Check, Smartphone } from "lucide-react";
import { Eyebrow } from "@/components/site/fx";
import { APK_URL, APP_STORE_URL } from "@/lib/content";
import type { Locale } from "@/i18n/config";
import { createTranslator, type MessageKey } from "@/i18n/translate";

const POINTS: MessageKey[] = ["app.point1", "app.point2", "app.point3"];

/**
 * Where to get the mobile app. The App Store badge is the artwork of Apple, which allows no change to
 * it. Google has no badge for an app that is still to come, so Google Play gets a plain label of our
 * own until the app is there.
 */
export function AppSection({ locale }: { locale: Locale }) {
  const t = createTranslator(locale);
  return (
    <section
      id="app"
      className="mx-auto grid max-w-[1248px] scroll-mt-10 grid-cols-1 items-center gap-11 px-4 pt-28 sm:px-6 sm:pt-[140px] lg:grid-cols-[7fr_5fr] lg:gap-14"
    >
      <div className="flex min-w-0 flex-col gap-[18px]">
        <Eyebrow>{t("app.eyebrow")}</Eyebrow>
        <h2 className="text-[32px] leading-[1.06] font-semibold tracking-[-0.04em] sm:text-[46px]">{t("app.title")}</h2>
        <p className="max-w-[560px] text-base leading-relaxed text-muted-foreground">{t("app.lead")}</p>
        <ul className="flex flex-col gap-2.5 text-subtle">
          {POINTS.map((p) => (
            <li key={p} className="flex items-center gap-2.5">
              <Check className="size-4 shrink-0 text-tone-green" strokeWidth={2.2} />
              {t(p)}
            </li>
          ))}
        </ul>
        <div className="mt-2.5 flex flex-wrap items-center gap-3.5">
          <a href={APP_STORE_URL} target="_blank" rel="noreferrer" className="rounded-lg">
            <Image src={`/app/app-store-${locale}.svg`} alt={t("app.appStore")} width={144} height={48} className="h-12 w-auto" />
          </a>
          <span className="inline-flex h-12 items-center gap-2.5 rounded-lg border border-dashed border-border-strong px-3.5 text-muted-foreground">
            <Smartphone aria-hidden="true" className="size-5 shrink-0" />
            <span className="flex flex-col leading-tight">
              <span className="text-[11px]">{t("app.soon")}</span>
              <span className="font-semibold">Google Play</span>
            </span>
          </span>
        </div>
        <p className="text-[13px] text-muted-foreground">
          {t.rich("app.apk", {
            link: (c) => (
              <a href={APK_URL} className="text-foreground underline underline-offset-4">
                {c}
              </a>
            ),
          })}
        </p>
      </div>
      <Image
        src="/app/iphone.webp"
        alt={t("app.screenshot")}
        width={640}
        height={1351}
        loading="lazy"
        className="mx-auto h-auto w-[250px] rounded-[38px] shadow-[0_40px_90px_-30px_rgb(23_163_122/0.55)] lg:w-[290px] lg:rounded-[44px]"
      />
    </section>
  );
}
