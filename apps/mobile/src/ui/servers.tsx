/** The rows to choose a server from, shared by the start page, the sheets and a server that is silent. */
import { getLocales } from "expo-localization";
import { useRouter } from "expo-router";
import { Fragment, useEffect, type ComponentProps, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { misfitInList, misfitText, waiting } from "@/lib/fitting";
import { formatBytes, hostOf } from "@/lib/format";
import { instances, loadInstances, type PublicInstance } from "@/lib/instances";
import { offline } from "@/lib/network";
import {
  communityOf,
  inspected,
  instanceOf,
  kindOfServer,
  nearestFirst,
  officialOf,
  selected,
  silent,
  suggestedOf,
} from "@/lib/servers";
import { signOut } from "@/lib/session";
import { forgetServer, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Card, icons, INSET, ItemRow, Row, Rows, SectionTitle, Sign, styles, Txt } from "./index";
import { SwipeRow } from "./swipe-row";
import { useColors } from "./theme";

/** The public list, asked again on every page that shows it and when the network is back. */
export function useInstances() {
  const noNetwork = useStore(offline);
  useEffect(() => {
    if (!noNetwork) void loadInstances();
  }, [noNetwork]);
  return useStore(instances);
}

/**
 * Whether a server is down, by the public list or by the last try. The app never connects to a
 * server only to find out, so nobody learns of someone who just looks at the list.
 */
function useDown() {
  const list = useStore(instances);
  const quiet = useStore(silent);
  return (url: string) => quiet.has(url) || instanceOf(url, list)?.online === false;
}

/** Why a server cannot take what waits to be sent, as far as the public list tells. */
function useMisfit() {
  const { t } = useTranslation();
  const list = useStore(instances);
  const what = useStore(waiting);
  return (url: string): string | null => {
    const reason = misfitInList(what, instanceOf(url, list));
    if (reason?.key === "problem.tooLarge") return t("server.tooSmall", { size: reason.size });
    return reason && misfitText(reason, t);
  };
}

const KINDS = {
  official: {
    of: officialOf,
    by: "server.officialBy",
    all: "server.allOfficial",
    page: "/server-official",
  },
  community: {
    of: communityOf,
    by: "server.communityBy",
    all: "server.allCommunity",
    page: "/server-community",
  },
} as const;
type Kind = keyof typeof KINDS;

/**
 * The public servers of a kind, the ones close by first. Those that are down come last, and so do
 * those that cannot take what waits to be sent.
 */
export function usePublicServers(kind: Kind): PublicInstance[] {
  const misfit = useMisfit();
  const list = nearestFirst(KINDS[kind].of(useStore(instances)), getLocales()[0]?.regionCode);
  return [...list.filter(({ url }) => !misfit(url)), ...list.filter(({ url }) => misfit(url))];
}

function Spinner() {
  return (
    <View style={styles.iconButton}>
      <ActivityIndicator color={useColors().accentText} />
    </View>
  );
}

/** The sign of a server: its flag, or a house for one that is on no list. */
export function ServerSign({
  url,
  ...look
}: { url: string } & Pick<ComponentProps<typeof Sign>, "chosen" | "small">) {
  const list = useStore(instances);
  const own = kindOfServer(url, list) === "own";
  return (
    <Sign icon={own ? icons.home : icons.server} flag={instanceOf(url, list)?.flag} {...look} />
  );
}

/** Who runs a server. */
export function useKind() {
  const { t } = useTranslation();
  const list = useStore(instances);
  return (url: string) => {
    const name = { official: "official", community: "communityOne", own: "own" } as const;
    const kind = kindOfServer(url, list);
    return t(kind ? `server.${name[kind]}` : "server.used");
  };
}

/** How much a server takes at once, as far as the public list tells. */
function useSize() {
  const { t } = useTranslation();
  const list = useStore(instances);
  return (url: string) => {
    const size = instanceOf(url, list)?.fileMaxSize;
    return size ? t("server.upTo", { size: formatBytes(size) }) : null;
  };
}

/** Who runs a server and how much it takes. */
export function useAbout() {
  const kind = useKind();
  const size = useSize();
  return (url: string) => [kind(url), size(url)].filter(Boolean).join(", ");
}

/** The button for the limits of a server. Only a tap on it asks the server. */
export function useInfo() {
  const { t } = useTranslation();
  const router = useRouter();
  return (url: string) => ({
    label: t("server.limitsOf", { host: hostOf(url) }),
    onPress: () => {
      inspected.set(url);
      router.push("/server-info");
    },
  });
}

/** One row each, which a swipe takes off the list. The one in use stays. */
export function useServerRows({
  checking,
  selected: chosen,
  onTake,
}: {
  checking: string | null;
  /** The selected one, the one in use if left out. */
  selected?: string | null;
  onTake: (url: string) => void;
}) {
  const { t } = useTranslation();
  const about = useAbout();
  const { server, servers } = useStore(settings);
  const down = useDown();
  const misfit = useMisfit();
  const info = useInfo();
  const inUse = (url: string) => url === server;
  return (urls: readonly string[]): ReactElement[] =>
    urls.map((url) => {
      const forget = () => {
        forgetServer(url);
        if (selected.get() === url) selected.set(null);
        void signOut(url);
      };
      const known = !inUse(url) && servers.some((one) => one.url === url);
      const isSilent = !inUse(url) && down(url);
      const reason = inUse(url) ? null : misfit(url);
      const isChosen = chosen === undefined ? inUse(url) : url === chosen;
      const row = (
        <ItemRow
          key={url}
          sign={<ServerSign url={url} chosen={isChosen} />}
          title={hostOf(url)}
          detail={isSilent ? t("server.silent") : (reason ?? about(url))}
          warning={isSilent}
          dim={isSilent || reason !== null}
          selected={isChosen}
          remove={known ? { label: t("common.delete"), onPress: forget } : undefined}
          onPress={reason ? undefined : () => onTake(url)}
          after={url === checking ? <Spinner /> : null}
          info={info(url)}
        />
      );
      if (!known) return row;
      return (
        <SwipeRow key={url} onDelete={forget}>
          {row}
        </SwipeRow>
      );
    });
}

/** One row each for servers of the public list, with what they take. */
function useInstanceRows({
  checking,
  current,
  onTake,
}: {
  checking: string | null;
  /** The one in use, or the selected one. */
  current: string | null;
  onTake: (url: string) => void;
}) {
  const { t } = useTranslation();
  const { servers } = useStore(settings);
  const down = useDown();
  const misfit = useMisfit();
  const sizeOf = useSize();
  const info = useInfo();
  return (list: readonly PublicInstance[]): ReactElement[] =>
    list.map((instance) => {
      const { url, name, flag, country } = instance;
      const detail = [
        // The flag says it already, and the list has the names in English only.
        flag ? null : country,
        sizeOf(url),
        servers.some((known) => known.url === url) && t("server.usedToo"),
      ];
      const isSilent = down(url);
      const reason = url === current ? null : misfit(url);
      const free = instance.online && !reason;
      return (
        <ItemRow
          key={url}
          sign={<Sign icon={icons.server} flag={flag} chosen={url === current} />}
          title={name}
          detail={
            isSilent
              ? t("server.silent")
              : (reason ??
                (name === hostOf(url) ? detail : [hostOf(url), ...detail])
                  .filter(Boolean)
                  .join(", "))
          }
          warning={isSilent}
          dim={isSilent || reason !== null}
          selected={url === current}
          // One that only failed to answer may be tried again.
          onPress={free ? () => onTake(url) : undefined}
          after={url === checking ? <Spinner /> : null}
          info={info(url)}
        />
      );
    });
}

/** A whole list of them in its sheet. */
export function InstanceRows({
  list,
  checking,
  onTake,
}: {
  list: readonly PublicInstance[];
  checking: string | null;
  onTake: (url: string) => void;
}) {
  const { server } = useStore(settings);
  const chosen = useStore(selected);
  const rows = useInstanceRows({ checking, current: server ?? chosen, onTake });
  return <Rows inset={INSET.item}>{rows(list)}</Rows>;
}

/** Some servers of a kind right on a page, and the way to all of them once there are more. */
export function useServersOf(
  kind: Kind,
  {
    checking,
    shown,
    choice = null,
    onTake,
  }: {
    checking: string | null;
    /** The servers with a row of their own on the page. */
    shown: readonly string[];
    choice?: string | null;
    onTake: (url: string) => void;
  },
): { title: string; by: string; rows: ReactElement[] } {
  const { t } = useTranslation();
  const router = useRouter();
  const { by, all, page } = KINDS[kind];
  const others = usePublicServers(kind).filter(({ url }) => !shown.includes(url));
  const suggested = suggestedOf(others, choice);
  const rows = useInstanceRows({ checking, current: choice, onTake })(suggested);
  if (others.length > suggested.length) {
    rows.push(
      <Row key="all" color="accentText" label={t(all)} onPress={() => router.push(page)} />,
    );
  }
  const official = others.length === 1 ? "server.official" : "server.officials";
  return { title: t(kind === "official" ? official : "server.community"), by: t(by), rows };
}

/** The servers someone has not used yet, below the own ones. */
export function OtherServers(props: Parameters<typeof useServersOf>[1]) {
  const { t } = useTranslation();
  const router = useRouter();
  const official = useServersOf("official", props);
  const community = useServersOf("community", props);
  return (
    <>
      {[official, community].map(
        ({ title, by, rows }) =>
          rows.length > 0 && (
            <Fragment key={by}>
              <SectionTitle>{title}</SectionTitle>
              <Txt kind="label" color="muted" style={local.by}>
                {by}
              </Txt>
              <Rows inset={INSET.item}>{rows}</Rows>
            </Fragment>
          ),
      )}
      <Card>
        <ItemRow
          sign={<Sign icon={icons.home} />}
          title={t("server.own")}
          detail={t("server.ownText")}
          onPress={() => router.push("/server-own")}
        />
      </Card>
    </>
  );
}

/** Up to four flags as small coins on each other. */
export function Flags({ list, size = 26 }: { list: readonly PublicInstance[]; size?: number }) {
  const colors = useColors();
  const flags = [...new Set(list.flatMap(({ flag }) => flag ?? []))].slice(0, 4);
  return (
    <View style={local.flags} importantForAccessibility="no-hide-descendants">
      {flags.map((flag, i) => (
        <View
          key={flag}
          style={[
            local.coin,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              marginLeft: i > 0 ? -size * 0.35 : 0,
              backgroundColor: colors.control,
              borderColor: colors.card,
            },
          ]}
        >
          <Text style={{ fontSize: size * 0.5, lineHeight: size * 0.66 }} allowFontScaling={false}>
            {flag}
          </Text>
        </View>
      ))}
    </View>
  );
}

const local = StyleSheet.create({
  by: { marginTop: -8, paddingHorizontal: 4 },
  flags: { flexDirection: "row" },
  coin: { borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
