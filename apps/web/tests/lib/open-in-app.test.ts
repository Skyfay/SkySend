import { describe, expect, it } from "vitest";
import { appAddress, appPlatform } from "../../src/lib/open-in-app.js";

const LINK = "https://files.example.com:8443/file/abc-123#s3cret_-";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0";

describe("appPlatform", () => {
  it("knows phones and tablets", () => {
    expect(appPlatform({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe("ios");
    expect(appPlatform({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe("android");
  });

  it("tells an iPad from the Mac it claims to be", () => {
    expect(appPlatform({ userAgent: MAC, maxTouchPoints: 5 })).toBe("ios");
    expect(appPlatform({ userAgent: MAC, maxTouchPoints: 0 })).toBeNull();
  });

  it("leaves computers out, with a touch screen too", () => {
    expect(appPlatform({ userAgent: WINDOWS, maxTouchPoints: 10 })).toBeNull();
    expect(appPlatform({ userAgent: LINUX, maxTouchPoints: 0 })).toBeNull();
  });
});

describe("appAddress", () => {
  // The app reads it in apps/mobile/src/lib/link-intent.ts, so this address never changes.
  it("carries the whole link to the app on iOS", () => {
    const address = appAddress(LINK, "ios");
    expect(address).toBe(
      "skysend://open?link=https%3A%2F%2Ffiles.example.com%3A8443%2Ffile%2Fabc-123%23s3cret_-",
    );
    expect(new URL(address).searchParams.get("link")).toBe(LINK);
  });

  it("names the app on Android and stays on the page without it", () => {
    const encoded = encodeURIComponent(LINK);
    expect(appAddress(LINK, "android")).toBe(
      `intent://open?link=${encoded}#Intent;scheme=skysend;package=app.skysend;S.browser_fallback_url=${encoded};end`,
    );
  });
});
