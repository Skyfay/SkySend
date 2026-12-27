import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { createTranslator } from "@/i18n/translate";
import { getPostBySlug } from "@/lib/blog";
import { OG_SIZE } from "@/lib/seo";

// The renderer of the cards loads no files from public/, so the logo goes in as a data URL.
const LOGO = `data:image/svg+xml;base64,${fs.readFileSync(path.join(process.cwd(), "public/logo.svg")).toString("base64")}`;

/** The social card of the site in a language, served at /og.png and /de/og.png. */
export function siteOgImage(locale: Locale) {
  const t = createTranslator(locale);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px",
          background: "#101012",
          color: "#f2f2f3",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "20px", fontSize: 40, fontWeight: 700 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO} alt="" width={80} height={80} />
          SkySend
        </div>
        <div style={{ display: "flex", marginTop: 48, fontSize: 52, fontWeight: 700, lineHeight: 1.15, maxWidth: 950 }}>
          {t("meta.ogHeadline")}
        </div>
        <div style={{ display: "flex", marginTop: 28, fontSize: 28, color: "#9c9ca4", maxWidth: 900 }}>
          {t("meta.tagline")}
        </div>
      </div>
    ),
    { ...OG_SIZE }
  );
}

/** The social card of a post, with its title in the language of the page. */
export function blogPostOgImage(locale: Locale, slug: string) {
  const t = createTranslator(locale);
  const post = getPostBySlug(slug, locale);
  const date = new Date(post.date).toLocaleDateString(INTL_LOCALE[locale], {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px",
          background: "#101012",
          color: "#f2f2f3",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px", fontSize: 28, fontWeight: 700, color: "#46c89d" }}>
          {t("meta.blogOgLabel")}
        </div>
        <div style={{ display: "flex", marginTop: 40, fontSize: 56, fontWeight: 700, lineHeight: 1.15, maxWidth: 1000 }}>
          {post.title}
        </div>
        <div style={{ display: "flex", marginTop: 32, fontSize: 26, color: "#9c9ca4" }}>
          {date} · {post.author}
        </div>
      </div>
    ),
    { ...OG_SIZE }
  );
}
