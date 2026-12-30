import Link from "next/link";
import Image from "next/image";
import {
  CHANGELOG_URL,
  CRYPTO_URL,
  DISCORD_URL,
  DOCS_URL,
  GITHUB_URL,
  LEGAL_NOTICE_URL,
  PRIVACY_URL,
  SECURITY_URL,
  SPONSOR_URL,
} from "@/lib/content";
import { localePath, type Locale } from "@/i18n/config";
import { createTranslator, type MessageKey } from "@/i18n/translate";

interface FooterLink {
  /** One address, or one per language for a page outside this site. */
  href: string | Record<Locale, string>;
  label: MessageKey;
  external?: boolean;
}

const FOOTER_COLUMNS: { title: MessageKey; links: FooterLink[] }[] = [
  {
    title: "footer.product",
    links: [
      { href: "/#features", label: "footer.features" },
      { href: "/#instances", label: "footer.publicInstances" },
      { href: "/roadmap", label: "footer.roadmap" },
      { href: "/report", label: "footer.report" },
    ],
  },
  {
    title: "footer.resources",
    links: [
      { href: DOCS_URL, label: "footer.documentation", external: true },
      { href: CRYPTO_URL, label: "footer.cryptoDesign", external: true },
      { href: CHANGELOG_URL, label: "footer.changelog", external: true },
      { href: SECURITY_URL, label: "footer.securityPolicy", external: true },
    ],
  },
  {
    title: "footer.community",
    links: [
      { href: GITHUB_URL, label: "footer.github", external: true },
      { href: DISCORD_URL, label: "footer.discord", external: true },
      { href: "/blog", label: "footer.blog" },
      { href: SPONSOR_URL, label: "footer.sponsor", external: true },
    ],
  },
  {
    title: "footer.legal",
    links: [
      { href: LEGAL_NOTICE_URL, label: "footer.legalNotice", external: true },
      { href: PRIVACY_URL, label: "footer.privacy", external: true },
    ],
  },
];

export function Footer({ locale }: { locale: Locale }) {
  const t = createTranslator(locale);
  return (
    <footer className="relative mt-28 border-t border-border/70 text-[13px] sm:mt-36">
      <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-8 px-6 py-10 sm:grid-cols-4 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
        <div className="col-span-2 flex flex-col gap-2.5 sm:col-span-4 lg:col-span-1">
          <Link href={localePath(locale, "/")} className="flex w-fit items-center gap-2.5 text-sm font-semibold">
            <Image src="/logo.svg" alt="" width={24} height={24} />
            SkySend
          </Link>
          <span className="text-faint">{t("footer.tagline")}</span>
        </div>

        {FOOTER_COLUMNS.map((column) => (
          <div key={column.title} className="flex flex-col gap-1 sm:gap-2">
            <h2 className="mb-1 font-medium sm:mb-0">{t(column.title)}</h2>
            {column.links.map((link) => {
              const target = typeof link.href === "string" ? link.href : link.href[locale];
              const href = link.external ? target : localePath(locale, target);
              return (
                <Link
                  key={href}
                  href={href}
                  target={link.external ? "_blank" : undefined}
                  rel={link.external ? "noreferrer" : undefined}
                  className="w-fit py-1.5 text-muted-foreground transition-colors hover:text-foreground sm:py-0"
                >
                  {t(link.label)}
                </Link>
              );
            })}
          </div>
        ))}
        <p className="col-span-full text-xs text-faint">{t("footer.trademarks")}</p>
      </div>
    </footer>
  );
}
