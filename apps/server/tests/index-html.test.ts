import { describe, expect, it } from "vitest";
import { accentCss, deriveAccent } from "@skysend/transfer";

import {
  injectAppBanner,
  injectServerConfig,
  injectSiteIdentity,
  isLinkPage,
  isPreviewImage,
  renderIndexHtml,
  resolveOgImage,
} from "../src/lib/index-html.js";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const TEMPLATE = `<html data-theme="__DEFAULT_THEME__" data-default-color-scheme="__DEFAULT_COLOR_SCHEME__">
  <head>
    <meta property="og:site_name" content="__CUSTOM_TITLE__" />
    <meta property="og:image" content="__OG_IMAGE__" />
    <meta name="twitter:card" content="__TWITTER_CARD__" />
    <meta name="twitter:image" content="__OG_IMAGE__" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>__CUSTOM_TITLE__ | Encrypted File & Note Transfer</title>
  </head>
</html>`;

const BASE_CONFIG = {
  BASE_URL: "https://send.example.com",
  CUSTOM_TITLE: "SkySend",
  CUSTOM_LOGO: undefined,
  CUSTOM_COLOR: undefined,
  CUSTOM_OG_IMAGE: undefined,
  CUSTOM_OG_IMAGE_STYLE: "logo",
  DEFAULT_THEME: "aurora",
  DEFAULT_COLOR_SCHEME: "system",
} as const;

function makeConfig(overrides: Partial<Parameters<typeof renderIndexHtml>[1]> = {}) {
  return { ...BASE_CONFIG, ...overrides };
}

// ── isPreviewImage ────────────────────────────────────────────────────────────

describe("isPreviewImage", () => {
  it("should accept raster formats regardless of case", () => {
    expect(isPreviewImage("/branding/logo.png")).toBe(true);
    expect(isPreviewImage("/branding/logo.JPG")).toBe(true);
    expect(isPreviewImage("https://cdn.example.com/banner.webp")).toBe(true);
  });

  it("should ignore the query string when reading the extension", () => {
    expect(isPreviewImage("https://cdn.example.com/banner.png?v=2")).toBe(true);
    expect(isPreviewImage("https://cdn.example.com/logo.svg?format=.png")).toBe(false);
  });

  it("should reject SVG and paths without an extension", () => {
    expect(isPreviewImage("/branding/logo.svg")).toBe(false);
    expect(isPreviewImage("https://cdn.example.com/logo")).toBe(false);
  });
});

// ── resolveOgImage ────────────────────────────────────────────────────────────

describe("resolveOgImage", () => {
  it("should fall back to the built-in logo as an absolute URL", () => {
    expect(resolveOgImage(makeConfig())).toBe("https://send.example.com/logo.png");
  });

  it("should prefer CUSTOM_OG_IMAGE over CUSTOM_LOGO", () => {
    const config = makeConfig({
      CUSTOM_LOGO: "/branding/logo.png",
      CUSTOM_OG_IMAGE: "/branding/preview.jpg",
    });
    expect(resolveOgImage(config)).toBe("https://send.example.com/branding/preview.jpg");
  });

  it("should use a raster CUSTOM_LOGO when no preview image is set", () => {
    const config = makeConfig({ CUSTOM_LOGO: "/branding/logo.png" });
    expect(resolveOgImage(config)).toBe("https://send.example.com/branding/logo.png");
  });

  it("should return null for an SVG CUSTOM_LOGO instead of the built-in logo", () => {
    const config = makeConfig({ CUSTOM_LOGO: "/branding/logo.svg" });
    expect(resolveOgImage(config)).toBeNull();
  });

  it("should keep an external URL unchanged", () => {
    const config = makeConfig({ CUSTOM_OG_IMAGE: "https://cdn.example.com/preview.png" });
    expect(resolveOgImage(config)).toBe("https://cdn.example.com/preview.png");
  });
});

// ── renderIndexHtml ───────────────────────────────────────────────────────────

describe("renderIndexHtml", () => {
  it("should fill every placeholder", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig());

    expect(html).not.toMatch(/__[A-Z_]+__/);
    expect(html).toContain('data-theme="aurora"');
    expect(html).toContain('data-default-color-scheme="system"');
    expect(html).toContain('<meta property="og:site_name" content="SkySend" />');
    expect(html).toContain('<meta property="og:image" content="https://send.example.com/logo.png" />');
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
    expect(html).toContain('<meta name="twitter:image" content="https://send.example.com/logo.png" />');
  });

  it("should use the large card for the banner style", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig({ CUSTOM_OG_IMAGE_STYLE: "banner" }));
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it("should drop both image tags when no preview image fits", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig({ CUSTOM_LOGO: "/branding/logo.svg" }));

    expect(html).not.toContain("og:image");
    expect(html).not.toContain("twitter:image");
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
  });

  it("should escape injected values", () => {
    const html = renderIndexHtml(
      TEMPLATE,
      makeConfig({
        CUSTOM_TITLE: `Tom & "Jerry" <Share>`,
        CUSTOM_OG_IMAGE: "https://cdn.example.com/preview.png?a=1&b=2",
      }),
    );

    expect(html).toContain('content="Tom &amp; &quot;Jerry&quot; &lt;Share&gt;"');
    expect(html).toContain('content="https://cdn.example.com/preview.png?a=1&amp;b=2"');
  });

  it("should not treat replacement patterns in the title as special", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig({ CUSTOM_TITLE: "Send $& Share $1" }));
    expect(html).toContain("<title>Send $&amp; Share $1 | Encrypted File & Note Transfer</title>");
  });

  it("should add no accent style without a CUSTOM_COLOR", () => {
    expect(renderIndexHtml(TEMPLATE, makeConfig())).not.toContain("skysend-accent");
  });

  it("should write the accent of CUSTOM_COLOR as the last element of the head", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig({ CUSTOM_COLOR: "#ff6b35" }));
    const style = `<style id="skysend-accent">${accentCss(deriveAccent("#ff6b35"))}</style>`;

    expect(html).toContain(style);
    expect(html.indexOf(style)).toBeGreaterThan(html.indexOf("<title>"));
    expect(html.indexOf("</head>")).toBe(html.indexOf(style) + style.length + "\n  ".length);
  });

  it("should keep the built-in favicon without a CUSTOM_LOGO", () => {
    const html = renderIndexHtml(TEMPLATE, makeConfig());
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
  });

  it("should put CUSTOM_LOGO into the favicon link, escaped and without the SVG type", () => {
    const html = renderIndexHtml(
      TEMPLATE,
      makeConfig({ CUSTOM_LOGO: "https://cdn.example.com/logo.png?a=1&b=2" }),
    );

    expect(html).toContain(
      '<link rel="icon" href="https://cdn.example.com/logo.png?a=1&amp;b=2" />',
    );
    expect(html).not.toContain("/favicon.svg");
  });
});

// ── injectServerConfig ────────────────────────────────────────────────────────

describe("injectServerConfig", () => {
  const PAGE = '<script type="application/json" id="skysend-config">__SERVER_CONFIG__</script>';

  it("should write the config as JSON into the data block", () => {
    const html = injectServerConfig(PAGE, { customTitle: "Send $& Share", storageLow: true });
    const json = html.slice(html.indexOf(">") + 1, html.lastIndexOf("</script>"));

    expect(JSON.parse(json)).toEqual({ customTitle: "Send $& Share", storageLow: true });
  });

  it("should keep a value from closing the script element", () => {
    const html = injectServerConfig(PAGE, { customTitle: "</script><script>alert(1)</script>" });

    expect(html.match(/<\/script>/g)).toHaveLength(1);
    const json = html.slice(html.indexOf(">") + 1, html.lastIndexOf("</script>"));
    expect(JSON.parse(json).customTitle).toBe("</script><script>alert(1)</script>");
  });
});

// ── injectAppBanner ───────────────────────────────────────────────────────────

describe("injectAppBanner", () => {
  const TAG =
    '<meta name="apple-itunes-app" content="app-id=6852605603, app-argument=skysend://" />';

  it("should add the banner to the home page and to How it works", () => {
    for (const path of ["/", "/how", "/how/"]) {
      expect(injectAppBanner(TEMPLATE, path)).toContain(`${TAG}\n  </head>`);
    }
  });

  it("should leave the pages of links and of the account alone", () => {
    for (const path of ["/file/abc", "/note/abc", "/d/abc", "/request/abc", "/inbox/abc", "/pair", "/cli-login", "/uploads"]) {
      expect(injectAppBanner(TEMPLATE, path)).toBe(TEMPLATE);
    }
  });
});

// ── injectSiteIdentity ────────────────────────────────────────────────────────

describe("injectSiteIdentity", () => {
  function readJsonLd(html: string): unknown {
    const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1];
    return JSON.parse(json ?? "null");
  }

  it("should name the address and the title of the instance on the home page", () => {
    const html = injectSiteIdentity(TEMPLATE, "/", makeConfig({ CUSTOM_TITLE: "My Share" }));

    expect(html).toContain('<link rel="canonical" href="https://send.example.com/" />');
    expect(readJsonLd(html)).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "My Share",
      url: "https://send.example.com/",
    });
    expect(html.indexOf("ld+json")).toBeLessThan(html.indexOf("</head>"));
  });

  it("should leave every other page alone", () => {
    for (const path of ["/how", "/file/abc", "/note/abc", "/d/abc", "/request/abc", "/inbox/abc", "/pair", "/cli-login", "/uploads", "//", "/unknown"]) {
      expect(injectSiteIdentity(TEMPLATE, path, makeConfig())).toBe(TEMPLATE);
    }
  });

  it("should keep a value from breaking out of its element", () => {
    const title = `</script><script>alert("$&")</script>`;
    const html = injectSiteIdentity(
      TEMPLATE,
      "/",
      makeConfig({ CUSTOM_TITLE: title, BASE_URL: `https://send.example.com/a"&<b>` }),
    );

    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(readJsonLd(html)).toMatchObject({ name: title });
    expect(html).toContain('href="https://send.example.com/a%22&amp;%3Cb%3E/"');
  });
});

// ── isLinkPage ────────────────────────────────────────────────────────────────

describe("isLinkPage", () => {
  it("should keep every page a link opens out of search engines", () => {
    for (const path of ["/file/abc", "/note/abc", "/request/abc", "/inbox/abc", "/d/abc", "/FILE/abc", "/file/abc%23key", "/file/abc#key", "/templates", "/templates%23export"]) {
      expect(isLinkPage(path), path).toBe(true);
    }
  });

  it("should leave the home page and the pages of the app alone", () => {
    for (const path of ["/", "/how", "/requests", "/uploads", "/pair", "/settings"]) {
      expect(isLinkPage(path), path).toBe(false);
    }
  });
});
