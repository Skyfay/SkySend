/** The mobile app, as its store and its Android build know it. */
const APP_ID = "app.skysend";
export const APP_STORE_URL = "https://apps.apple.com/app/skysend-encrypted-sharing/id6852605603";
const APK_URL = "https://github.com/Skyfay/SkySend/releases/latest/download/skysend.apk";

export type AppPlatform = "ios" | "android";

/**
 * The phone or tablet this page runs on, null on a computer. An iPad calls itself a Mac, but no
 * Mac has a touch screen.
 */
export function appPlatform({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, "userAgent" | "maxTouchPoints">): AppPlatform | null {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "ios";
  return /Android/.test(userAgent) ? "android" : null;
}

/** Where the platform gets the app. */
export const appDownload = (platform: AppPlatform) =>
  platform === "ios" ? APP_STORE_URL : APK_URL;

/**
 * The address that opens a share link in the app. The link goes from the browser to the app on the
 * same device, so its key reaches no server. No list of servers has to name this one for it.
 *
 * Android gets an intent, which names the app, so no other app can take the link. Where the app is
 * missing, Chrome would look for it on Google Play, unless it knows a page to go to. That is the
 * page it is on already, which it loads again. `triedApp` lets the new page know.
 */
export function appAddress(link: string, platform: AppPlatform): string {
  const encoded = encodeURIComponent(link);
  if (platform === "ios") return `skysend://open?link=${encoded}`;
  const intent = ["scheme=skysend", `package=${APP_ID}`, `S.browser_fallback_url=${encoded}`];
  return `intent://open?link=${encoded}#Intent;${intent.join(";")};end`;
}

const TRIED_KEY = "skysend-app-tried";
/** Long enough for a slow phone to load the page again. */
const TRIED_MS = 10_000;

/** Remembers a tap on the button for the next page of this tab. It holds nothing but the time. */
export function rememberTry() {
  try {
    sessionStorage.setItem(TRIED_KEY, String(Date.now()));
  } catch {
    // Without storage the help is missing after a reload, the button works all the same.
  }
}

/** Whether this page was loaded because the app did not open. */
export function triedApp(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(TRIED_KEY)) < TRIED_MS;
  } catch {
    return false;
  }
}
