/** The rows to choose a server from, shared by the start page, the sheets and a server that is silent. */
import { useRouter } from "expo-router";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { apiFor } from "@/lib/api";
import { CONNECT_MS, withTimeout } from "@/lib/bytes";
import { hostOf } from "@/lib/format";
import { instances, loadInstances, type PublicInstance } from "@/lib/instances";
import { offline } from "@/lib/network";
import {
  communityOf,
  instanceOf,
  kindOfServer,
  limitsOf,
  officialOf,
  selected,
} from "@/lib/servers";
import { signOut } from "@/lib/session";
import { forgetServer, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Icon, icons, INSET, ItemRow, Rows, Sign, styles } from "./index";
import { Pigeon } from "./pigeon";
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

/** The known servers that do not answer. Only their own config is asked, nothing is sent. */
export function useSilentServers(): ReadonlySet<string> {
  const [silent, setSilent] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (offline.get()) return;
    let live = true;
    for (const { url } of settings.get().servers) {
      withTimeout(apiFor(url).fetchConfig(), CONNECT_MS).catch(() => {
        if (live) setSilent((others) => new Set(others).add(url));
      });
    }
    return () => {
      live = false;
    };
  }, []);
  return silent;
}

function Spinner() {
  return (
    <View style={styles.iconButton}>
      <ActivityIndicator color={useColors().accentText} />
    </View>
  );
}

function Check() {
  return (
    <View style={styles.iconButton}>
      <Icon name={icons.check} size={18} color={useColors().accentText} />
    </View>
  );
}

/** The sign of a server: its flag, or a house for one that is on no list. */
export function ServerSign({ url }: { url: string }) {
  const list = useStore(instances);
  const own = kindOfServer(url, list) === "own";
  return <Sign icon={own ? icons.home : icons.server} flag={instanceOf(url, list)?.flag} />;
}

/** Who runs a server and how much it takes. */
function useAbout() {
  const { t } = useTranslation();
  const list = useStore(instances);
  return (url: string) => {
    const kind = kindOfServer(url, list);
    if (!kind) return t("server.used");
    const name = { official: "official", community: "communityOne", own: "own" } as const;
    return [t(`server.${name[kind]}`), limitsOf(instanceOf(url, list), t).size]
      .filter(Boolean)
      .join(", ");
  };
}

/** One row each, which a swipe takes off the list. The one in use stays. */
export function useServerRows({
  checking,
  silent,
  mark,
  selected: chosen,
  onTake,
}: {
  checking: string | null;
  silent?: ReadonlySet<string>;
  /** The selected one, the one in use if left out. */
  selected?: string | null;
  /** What stands at the end of a row, a check for the one in use if left out. */
  mark?: (url: string) => ReactNode;
  onTake: (url: string) => void;
}) {
  const { t } = useTranslation();
  const about = useAbout();
  const { server, servers } = useStore(settings);
  const inUse = (url: string) => url === server;
  return (urls: readonly string[]): ReactElement[] =>
    urls.map((url) => {
      const forget = () => {
        forgetServer(url);
        if (selected.get() === url) selected.set(null);
        void signOut(url);
      };
      const known = !inUse(url) && servers.some((one) => one.url === url);
      const isSilent = silent?.has(url) ?? false;
      const row = (
        <ItemRow
          key={url}
          sign={<ServerSign url={url} />}
          title={hostOf(url)}
          detail={isSilent ? t("server.silent") : about(url)}
          warning={isSilent}
          selected={chosen === undefined ? inUse(url) : url === chosen}
          remove={known ? { label: t("common.delete"), onPress: forget } : undefined}
          onPress={() => onTake(url)}
          after={url === checking ? <Spinner /> : mark ? mark(url) : inUse(url) ? <Check /> : null}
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

/** The ways to a server that is not among the own ones. */
export function useOtherWays({
  checking,
  shown,
  onTake,
}: {
  checking: string | null;
  /** The servers with a row of their own on the page. */
  shown: readonly string[];
  onTake: (url: string) => void;
}): ReactElement[] {
  const { t } = useTranslation();
  const router = useRouter();
  const list = useStore(instances);
  const official = officialOf(list);
  const community = communityOf(list);
  const only = official.length === 1 ? official[0] : undefined;
  return [
    ...(only && !shown.includes(only.url)
      ? [
          <ItemRow
            key="official"
            sign={<Sign icon={icons.server} flag={only.flag} />}
            title={t("server.official")}
            detail={[hostOf(only.url), limitsOf(only, t).size].filter(Boolean).join(", ")}
            onPress={() => onTake(only.url)}
            after={only.url === checking ? <Spinner /> : null}
          />,
        ]
      : []),
    ...(official.length > 1
      ? [
          <ItemRow
            key="officials"
            sign={
              <Sign>
                <Pigeon size={38} />
              </Sign>
            }
            title={t("server.officials")}
            detail={t("server.choices", { count: official.length })}
            onPress={() => router.push("/server-official")}
          />,
        ]
      : []),
    <ItemRow
      key="community"
      sign={<Sign icon={icons.community} />}
      title={t("server.community")}
      detail={
        Array.isArray(list)
          ? t("server.choices", { count: community.length })
          : t("server.communityBy")
      }
      onPress={() => router.push("/server-community")}
    />,
    <ItemRow
      key="own"
      sign={<Sign icon={icons.home} />}
      title={t("server.own")}
      detail={t("server.ownText")}
      onPress={() => router.push("/server-own")}
    />,
  ];
}

/** Servers of the public list, with what they take. */
export function InstanceRows({
  list,
  checking,
  onTake,
}: {
  list: readonly PublicInstance[];
  checking: string | null;
  onTake: (url: string) => void;
}) {
  const { t } = useTranslation();
  const { server, servers } = useStore(settings);
  const chosen = useStore(selected);
  const current = server ?? chosen;
  return (
    <Rows inset={INSET.item}>
      {list.map((instance) => {
        const { url, name, flag, country } = instance;
        const { size, perDay } = limitsOf(instance, t);
        const detail = [
          // The flag says it already, and the list has the names in English only.
          flag ? null : country,
          size,
          perDay,
          servers.some((known) => known.url === url) && t("server.usedToo"),
        ];
        return (
          <ItemRow
            key={url}
            sign={<Sign icon={icons.server} flag={flag} />}
            title={name}
            detail={(name === hostOf(url) ? detail : [hostOf(url), ...detail])
              .filter(Boolean)
              .join(", ")}
            selected={url === current}
            onPress={() => onTake(url)}
            after={url === checking ? <Spinner /> : url === current ? <Check /> : null}
          />
        );
      })}
    </Rows>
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
  flags: { flexDirection: "row" },
  coin: { borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
