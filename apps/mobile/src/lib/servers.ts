/** Which servers the app offers, and what it knows about one. */
import { formatBytes } from "./format";
import { isOfficial, type PublicInstance } from "./instances";
import { createStore } from "./store";

/** For the first start without the list, so the way through the app does not depend on it. */
const FALLBACK: PublicInstance = {
  name: "ch.skysend.app",
  url: "https://ch.skysend.app",
  flag: "🇨🇭",
  online: true,
};

type List = PublicInstance[] | "failed" | null;

/** The servers of the project that answer. */
export const officialOf = (list: List): PublicInstance[] =>
  Array.isArray(list) ? list.filter(({ url, online }) => online && isOfficial(url)) : [FALLBACK];

/** The servers of other people that answer. */
export const communityOf = (list: List): PublicInstance[] =>
  Array.isArray(list) ? list.filter(({ url, online }) => online && !isOfficial(url)) : [];

/** The flag of a region like CH. */
const flagOf = (region: string) =>
  String.fromCodePoint(...[...region.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

/** The one in the country the device is set to, otherwise the first. Nobody is asked where they are. */
export const nearest = (
  official: readonly PublicInstance[],
  region: string | null | undefined,
): PublicInstance | undefined =>
  official.find(({ flag }) => region && /^[a-z]{2}$/i.test(region) && flag === flagOf(region)) ??
  official[0];

/** What the list says about a server. */
export const instanceOf = (url: string, list: List): PublicInstance | undefined =>
  (Array.isArray(list) ? list : [FALLBACK]).find((instance) => instance.url === url);

/** Who runs a server. Null while only the list could tell. */
export function kindOfServer(url: string, list: List): "official" | "community" | "own" | null {
  if (isOfficial(url)) return "official";
  if (!Array.isArray(list)) return null;
  return instanceOf(url, list) ? "community" : "own";
}

/** How much a server takes at once, and per day where it has a limit. */
export const limitsOf = (
  instance: PublicInstance | undefined,
  t: (key: "server.upTo" | "server.perDay", values: { size: string }) => string,
) => {
  const { fileMaxSize, fileUploadQuotaBytes } = instance ?? {};
  return {
    size: fileMaxSize ? t("server.upTo", { size: formatBytes(fileMaxSize) }) : null,
    perDay: fileUploadQuotaBytes
      ? t("server.perDay", { size: formatBytes(fileUploadQuotaBytes) })
      : null,
  };
};

/** What is selected on the start page, before a server is in use. Its sheets choose it as well. */
export const selected = createStore<string | null>(null);
