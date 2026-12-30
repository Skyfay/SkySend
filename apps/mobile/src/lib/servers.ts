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

/** Those that are down come last. Which ones are is up to the list, the app asks none of them. */
const upFirst = (list: readonly PublicInstance[]): PublicInstance[] => [
  ...list.filter(({ online }) => online),
  ...list.filter(({ online }) => !online),
];

/** The servers of the project. */
export const officialOf = (list: List): PublicInstance[] =>
  Array.isArray(list) ? upFirst(list.filter(({ url }) => isOfficial(url))) : [FALLBACK];

/** The servers of other people. */
export const communityOf = (list: List): PublicInstance[] =>
  Array.isArray(list) ? list.filter(({ url }) => !isOfficial(url)) : [];

/** The flag of a region like CH. */
const flagOf = (region: string) =>
  String.fromCodePoint(...[...region.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

/** The one in the country the device is set to, otherwise the first. One that is down only if all are. */
export const nearest = (
  official: readonly PublicInstance[],
  region: string | null | undefined,
): PublicInstance | undefined =>
  official.find(
    ({ flag, online }) => online && region && /^[a-z]{2}$/i.test(region) && flag === flagOf(region),
  ) ?? official[0];

// Where most of a continent is nearer to each other than to the rest. Everything else is Europe,
// Africa and the Middle East.
const AMERICAS =
  "AG AI AR AW BB BL BM BO BQ BR BS BZ CA CL CO CR CU CW DM DO EC FK GD GF GL GP GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PM PR PY SR SV SX TC TT US UY VC VE VG VI";
const ASIA_PACIFIC =
  "AF AS AU BD BN BT CC CK CN CX FJ FM GU HK ID IN IO JP KG KH KI KP KR KZ LA LK MH MM MN MO MP MV MY NC NF NP NR NU NZ PF PG PH PK PN PW SB SG TH TJ TK TL TM TO TV TW UM UZ VN VU WF WS";
const PART_OF_WORLD = new Map(
  [AMERICAS, ASIA_PACIFIC].flatMap((regions, part) =>
    regions.split(" ").map((region) => [flagOf(region), part] as const),
  ),
);

/** 0 in the same country, 1 in the same part of the world, otherwise 2. */
function distance(flag: string | undefined, region: string | null | undefined): number {
  if (!flag || !region || !/^[a-z]{2}$/i.test(region)) return 2;
  const here = flagOf(region);
  if (flag === here) return 0;
  return PART_OF_WORLD.get(flag) === PART_OF_WORLD.get(here) ? 1 : 2;
}

/** A place in the order for each server, drawn once, so nothing jumps while the app runs. */
const draws = new Map<string, number>();
function drawOf(url: string): number {
  const draw = draws.get(url) ?? Math.random();
  draws.set(url, draw);
  return draw;
}

/**
 * The ones close to the region the device is set to first, mixed among themselves, so no server
 * gets all the uploads. Those that are down come last. The region stays on the device.
 */
export const nearestFirst = (
  list: readonly PublicInstance[],
  region: string | null | undefined,
): PublicInstance[] =>
  upFirst(
    [...list].sort(
      (a, b) =>
        distance(a.flag, region) - distance(b.flag, region) || drawOf(a.url) - drawOf(b.url),
    ),
  );

/** How many community servers a page shows itself. The others are one tap away. */
export const SUGGESTED = 3;

/** The ones a page shows itself. The selected one is always among them. */
export function suggestedOf(
  list: readonly PublicInstance[],
  choice: string | null | undefined,
): PublicInstance[] {
  const first = list.slice(0, SUGGESTED);
  const chosen = list.find(({ url }) => url === choice);
  return chosen && !first.includes(chosen) ? [chosen, ...first.slice(0, -1)] : first;
}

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

/** The servers that did not answer when someone chose them last. */
export const silent = createStore<ReadonlySet<string>>(new Set());

export function noteSilence(url: string, isSilent: boolean): void {
  if (silent.get().has(url) === isSilent) return;
  const next = new Set(silent.get());
  if (isSilent) next.add(url);
  else next.delete(url);
  silent.set(next);
}
