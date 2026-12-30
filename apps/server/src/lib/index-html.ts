import { extname } from "node:path";
import { accentCss, deriveAccent } from "@skysend/transfer";
import type { Config } from "./config.js";

type IndexHtmlConfig = Pick<
  Config,
  | "BASE_URL"
  | "CUSTOM_TITLE"
  | "CUSTOM_LOGO"
  | "CUSTOM_COLOR"
  | "CUSTOM_OG_IMAGE"
  | "CUSTOM_OG_IMAGE_STYLE"
  | "DEFAULT_THEME"
  | "DEFAULT_COLOR_SCHEME"
>;

/** Image types that messengers and social networks render in link previews. SVG is not one. */
const PREVIEW_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

/** Built-in preview image shipped in the SPA's public folder. */
const DEFAULT_OG_IMAGE = "/logo.png";

/** True when a URL or absolute path points at an image type link previews can show. */
export function isPreviewImage(value: string): boolean {
  // The base only exists to parse absolute paths, the host is never used.
  const { pathname } = new URL(value, "http://localhost");
  return PREVIEW_IMAGE_EXTENSIONS.has(extname(pathname).toLowerCase());
}

/**
 * Picks the link preview image as an absolute URL, which the Open Graph spec requires.
 * Returns null for an SVG or other unsupported CUSTOM_LOGO, because falling back to the
 * built-in logo would show SkySend branding on a white-labeled instance.
 */
export function resolveOgImage(config: IndexHtmlConfig): string | null {
  let source: string | null = DEFAULT_OG_IMAGE;
  if (config.CUSTOM_OG_IMAGE) {
    source = config.CUSTOM_OG_IMAGE;
  } else if (config.CUSTOM_LOGO) {
    source = isPreviewImage(config.CUSTOM_LOGO) ? config.CUSTOM_LOGO : null;
  }
  return source && new URL(source, config.BASE_URL).href;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Fills the runtime placeholders in the built index.html.
 * Values are HTML-escaped and inserted through a replacer function, so a "$&" in
 * CUSTOM_TITLE is not read as a replacement pattern.
 */
export function renderIndexHtml(template: string, config: IndexHtmlConfig): string {
  const ogImage = resolveOgImage(config);
  const twitterCard = config.CUSTOM_OG_IMAGE_STYLE === "banner" ? "summary_large_image" : "summary";

  // An empty image tag makes some crawlers fetch the page URL as an image, so drop the tags.
  const html = ogImage ? template : template.replace(/\s*<meta\b[^>]*__OG_IMAGE__[^>]*>/g, "");

  // The tab shows the custom logo from the start, instead of the built-in one until the app runs.
  const favicon = config.CUSTOM_LOGO
    ? html.replace(
        /<link rel="icon"[^>]*>/,
        () => `<link rel="icon" href="${escapeHtml(config.CUSTOM_LOGO ?? "")}" />`,
      )
    : html;

  // The accent of CUSTOM_COLOR, last in <head> so it wins over the stylesheet. Applied by the
  // app instead, it came after the first style calculation, and every element with a color
  // transition faded from the built-in green to the custom color. The CSS holds only hex and
  // rgba values deriveAccent() computes, so nothing of the operator's text reaches it.
  const accented = config.CUSTOM_COLOR
    ? favicon.replace(
        "</head>",
        () =>
          `<style id="skysend-accent">${accentCss(deriveAccent(config.CUSTOM_COLOR))}</style>\n  </head>`,
      )
    : favicon;

  return (
    accented
      .replace(/__CUSTOM_TITLE__/g, () => escapeHtml(config.CUSTOM_TITLE))
      // Both are Zod enums. The theme styles the page through <html data-theme>, and
      // public/theme-init.js reads the color scheme before the first paint.
      .replace(/__DEFAULT_THEME__/g, () => config.DEFAULT_THEME)
      .replace(/__DEFAULT_COLOR_SCHEME__/g, () => config.DEFAULT_COLOR_SCHEME)
      .replace(/__OG_IMAGE__/g, () => escapeHtml(ogImage ?? ""))
      .replace(/__TWITTER_CARD__/g, () => twitterCard)
  );
}

/** The SkySend app in the App Store. */
const IOS_APP_ID = "6852605603";

/** The only pages with the banner. No share link opens one of them. */
const APP_BANNER_PATHS = new Set(["/", "/how", "/how/"]);

/**
 * Adds Apple's Smart App Banner to the home page and to "How it works" (CUSTOM_IOS_APP_BANNER).
 * Never on the page of a link: the app would open without its content, and the address holds
 * the secret. The fixed app-argument only opens the app. It keeps Safari from picking an address
 * of its own, also when someone moves on to a link while the banner is still there.
 */
export function injectAppBanner(html: string, path: string): string {
  if (!APP_BANNER_PATHS.has(path)) return html;
  const tag = `<meta name="apple-itunes-app" content="app-id=${IOS_APP_ID}, app-argument=skysend://" />`;
  return html.replace("</head>", () => `  ${tag}\n  </head>`);
}

/**
 * Names the address and the site name of this instance on its home page. All instances look
 * alike, so without it Google may list one as a copy of another, under the name of that one.
 * Only on the home page: every other path gets the same HTML, and a canonical link there would
 * call it a copy of the home page. The address comes from BASE_URL, never from the request.
 * JSON-LD is a data block like the config below, so the CSP needs no exception for it either.
 */
export function injectSiteIdentity(
  html: string,
  path: string,
  config: Pick<Config, "BASE_URL" | "CUSTOM_TITLE">,
): string {
  if (path !== "/") return html;
  const url = new URL(`${config.BASE_URL}/`).href;
  const json = jsonForScript({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: config.CUSTOM_TITLE,
    url,
  });
  const tags = `<link rel="canonical" href="${escapeHtml(url)}" />
    <script type="application/ld+json">${json}</script>`;
  return html.replace("</head>", () => `  ${tags}\n  </head>`);
}

/** The pages a link opens. React Router matches paths in any case, so this does too. */
const LINK_PAGE = /^\/(?:(?:file|note|request|inbox|d)\/|templates)/i;

/**
 * Whether search engines must leave a page out, because a link opens it. A link someone posted in
 * public would otherwise be listed with its ID, and one that a mail gateway rewrote ("#" to "%23")
 * even with its key. robots.txt must not block these paths, or no crawler gets to see the header.
 */
export function isLinkPage(path: string): boolean {
  return LINK_PAGE.test(path);
}

/** JSON for a script element. "<" is escaped so no value can close the element. */
function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Writes the public config into the page as a JSON data block, which the SPA reads before its
 * first render. Without it the app drew the built-in SkySend branding until /api/config answered.
 * A data block is never executed, so the CSP needs no inline-script exception.
 */
export function injectServerConfig(html: string, payload: unknown): string {
  const json = jsonForScript(payload);
  return html.replace("__SERVER_CONFIG__", () => json);
}
