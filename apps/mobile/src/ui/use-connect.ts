import { useNavigation, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import { apiFor } from "@/lib/api";
import { CONNECT_MS, withTimeout } from "@/lib/bytes";
import { serverFailed, takeConfig } from "@/lib/config";
import { misfitOf, waiting } from "@/lib/fitting";
import { hostOf } from "@/lib/format";
import { instances } from "@/lib/instances";
import { offline } from "@/lib/network";
import { remainingAt } from "@/lib/quota";
import { instanceOf, noteSilence, selected } from "@/lib/servers";
import { chooseServer, serverFrom, setStartWith, settings } from "@/lib/settings";
import { tap } from "./index";

/** The sheets to choose a server, which can lie on each other. */
const SHEET = /^server/;

/** Closes them all at once and leaves alone what lies below, like a note someone writes. */
function useCloseSheets() {
  const router = useRouter();
  const navigation = useNavigation();
  return () => {
    const names = navigation.getState()?.routes.map(({ name }) => name) ?? [];
    const others = names.findLastIndex((name) => !SHEET.test(name));
    const open = names.length - 1 - others;
    if (open > 0) router.dismiss(open);
  };
}

/** What the taps on a server do, with the one that is being asked right now. */
export function useConnect() {
  const { t } = useTranslation();
  const close = useCloseSheets();
  const [checking, setChecking] = useState<string | null>(null);
  // Whoever closes the sheet before the answer is there does not want the server any more.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const saySilent = (url: string, again: () => void) => {
    // Not selected any more, unless it was typed in and is nowhere else.
    if (instanceOf(url, instances.get()) && selected.get() === url) selected.set(null);
    const { server } = settings.get();
    const stay = server && !serverFailed() ? [t("offline.stay", { host: hostOf(server) })] : [];
    Alert.alert(t("send.offline", { host: hostOf(url) }), [t("offline.maybe"), ...stay].join(" "), [
      { text: t("common.ok"), style: "cancel" },
      { text: t("common.retry"), onPress: again },
    ]);
  };

  /** Why it does not take what waits to be sent. */
  const misfitAt = async (url: string, config: ServerConfig): Promise<string | null> => {
    const what = waiting.get();
    if (!what) return null;
    const reason = misfitOf(what, config, await remainingAt(url, config, what.kind));
    if (!reason) return null;
    if (!("value" in reason)) return t(reason.key, reason);
    const value =
      reason.key === "send.expires"
        ? t("send.after", { time: reason.value })
        : (reason.value ?? t("send.unlimited"));
    return t("server.noOption", { option: `${t(reason.key)} ${value}` });
  };

  const ask = async (
    url: string,
    onSilent: () => void,
    onAnswer: (config: ServerConfig) => void,
  ) => {
    if (checking) return;
    if (offline.get()) {
      Alert.alert(t("offline.title"));
      return;
    }
    setChecking(url);
    const config = await withTimeout(apiFor(url).fetchConfig(), CONNECT_MS).catch(() => null);
    noteSilence(url, config === null);
    const misfit = config && (await misfitAt(url, config));
    if (!here.current) return;
    setChecking(null);
    if (!config) return onSilent();
    if (misfit) {
      const { server } = settings.get();
      const stay = server ? [t("offline.stay", { host: hostOf(server) })] : [];
      Alert.alert(t("server.doesNotFit", { host: hostOf(url) }), [misfit, ...stay].join(" "));
      return;
    }
    tap();
    onAnswer(config);
  };

  /** Uses a server from now on, and on every start if `always`. */
  const connect = (url: string, always = false): void => {
    const choose = (customColor: string | null) => {
      if (always) setStartWith(url);
      chooseServer(url, customColor);
      close();
    };
    const known = settings.get().servers.find((server) => server.url === url);
    // It was a server before, and the links are there without it as well.
    // What waits to be sent has to fit, though, and only the server can tell.
    if (known && !waiting.get() && (offline.get() || settings.get().server === null)) {
      choose(known.color);
      return;
    }
    void ask(
      url,
      () => saySilent(url, () => connect(url, always)),
      (config) => {
        takeConfig(url, config);
        choose(config.customColor);
      },
    );
  };

  /** Takes a server of a list: at once, or as the selection of the start page. */
  const take = (url: string) => {
    const { server } = settings.get();
    if (server === url) return close();
    if (server !== null) return connect(url);
    tap();
    selected.set(url);
    close();
  };

  /** Takes an address someone typed, once a server answers there. */
  const takeTyped = (text: string) => {
    const url = serverFrom(text);
    if (!url) {
      Alert.alert(t("server.notFound"), t("server.invalid"));
      return;
    }
    void ask(
      url,
      () => Alert.alert(t("server.notFound"), t("server.notSkySend", { host: hostOf(url) })),
      (config) => {
        if (settings.get().server !== null) {
          takeConfig(url, config);
          chooseServer(url, config.customColor);
        } else {
          selected.set(url);
        }
        close();
      },
    );
  };

  return { checking, connect, take, takeTyped };
}
