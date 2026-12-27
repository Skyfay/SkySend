import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Switch, View } from "react-native";
import { apiFor } from "@/lib/api";
import { withTimeout } from "@/lib/bytes";
import { refreshConfig } from "@/lib/config";
import { formatBytes, hostOf } from "@/lib/format";
import { fetchPublicInstances, isOfficial, type PublicInstance } from "@/lib/instances";
import { offline } from "@/lib/network";
import { chooseServer, forgetServer, serverFrom, setStartWith, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Field,
  Hint,
  Icon,
  IconButton,
  icons,
  ItemRow,
  Row,
  Rows,
  SectionTitle,
  styles,
  tap,
  Txt,
} from "./index";
import { OfflineNotice } from "./no-server";
import { isIOS, useColors } from "./theme";

/** The servers used before, the public ones and an address of your own, like in the CLI. */
export function ServerChoice({ onChosen }: { onChosen: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  const { server, servers, startWith } = useStore(settings);
  const [always, setAlways] = useState(startWith !== null);
  const [address, setAddress] = useState("");
  const [checking, setChecking] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ at: "own" | "list"; text: string } | null>(null);
  const [instances, setInstances] = useState<PublicInstance[] | "failed" | null>(null);

  const noNetwork = useStore(offline);

  // Once more when the network is back.
  useEffect(() => {
    let live = true;
    fetchPublicInstances().then(
      (list) => live && setInstances(list),
      () => live && setInstances((known) => (Array.isArray(known) ? known : "failed")),
    );
    return () => {
      live = false;
    };
  }, [noNetwork]);

  const use = async (candidate: string | null, at: "own" | "list") => {
    if (checking) return;
    if (!candidate) {
      setProblem({ at, text: t("server.invalid") });
      return;
    }
    setProblem(null);
    const known = servers.find(({ url }) => url === candidate);
    if (noNetwork && known) {
      // It was a server before, and the list of links is there without a network as well.
      chooseServer(candidate, known.color, always);
      onChosen();
      return;
    }
    setChecking(candidate);
    try {
      const { customColor } = await withTimeout(apiFor(candidate).fetchConfig());
      tap();
      chooseServer(candidate, customColor, always);
      void refreshConfig();
      onChosen();
    } catch {
      setProblem({ at, text: t("server.notSkySend", { host: hostOf(candidate) }) });
    } finally {
      setChecking(null);
    }
  };

  const mark = (url: string) =>
    url === checking ? (
      <View style={styles.iconButton}>
        <ActivityIndicator color={colors.accentText} />
      </View>
    ) : url === server ? (
      <View style={styles.iconButton}>
        <Icon name={icons.check} size={18} color={colors.accentText} />
      </View>
    ) : undefined;
  const publics = Array.isArray(instances)
    ? instances.filter((instance) => !servers.some(({ url }) => url === serverFrom(instance.url)))
    : [];
  const flagOf = (url: string) =>
    Array.isArray(instances)
      ? instances.find((instance) => serverFrom(instance.url) === url)?.flag
      : undefined;
  const group = (title: string, official: boolean) => {
    const list = publics.filter((instance) => isOfficial(instance.url) === official);
    return (
      list.length > 0 && (
        <>
          <SectionTitle>{title}</SectionTitle>
          <Rows>
            {list.map((instance) => (
              <ItemRow
                key={instance.url}
                icon={icons.server}
                flag={instance.flag}
                title={instance.name}
                detail={[
                  instance.name === hostOf(instance.url) ? null : hostOf(instance.url),
                  // The flag says it already, and the list has the names in English only.
                  instance.flag ? null : instance.country,
                  instance.fileMaxSize &&
                    t("server.upTo", { size: formatBytes(instance.fileMaxSize) }),
                  instance.fileUploadQuotaBytes &&
                    t("server.perDay", { size: formatBytes(instance.fileUploadQuotaBytes) }),
                ]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() => void use(serverFrom(instance.url), "list")}
                after={mark(serverFrom(instance.url) ?? "")}
              />
            ))}
          </Rows>
        </>
      )
    );
  };
  const problemAt = (at: "own" | "list") =>
    problem?.at === at && <Hint danger>{problem.text}</Hint>;

  return (
    <>
      <OfflineNotice />
      <Rows>
        <Row
          label={t("server.always")}
          after={
            <Switch
              accessibilityLabel={t("server.always")}
              value={always}
              trackColor={{ true: colors.accent }}
              thumbColor={isIOS || !always ? undefined : colors.onAccent}
              onValueChange={(on) => {
                setAlways(on);
                // Without a server in use it counts for the one that is chosen next.
                if (server) setStartWith(on ? server : null);
              }}
            />
          }
        />
      </Rows>
      <Hint>
        {t(always ? (server ? "server.alwaysThis" : "server.alwaysNext") : "server.asks", {
          host: server ? hostOf(server) : "",
        })}
      </Hint>
      {problemAt("list")}
      {servers.length > 0 && (
        <>
          <SectionTitle>{t("server.yours")}</SectionTitle>
          <Rows>
            {servers.map(({ url }) => (
              <ItemRow
                key={url}
                icon={icons.server}
                flag={flagOf(url)}
                title={hostOf(url)}
                detail={t(url === startWith ? "server.fixed" : "server.used")}
                onPress={() => void use(url, "list")}
                after={
                  mark(url) ?? (
                    <IconButton
                      icon={icons.remove}
                      label={t("send.remove", { name: hostOf(url) })}
                      onPress={() => forgetServer(url)}
                    />
                  )
                }
              />
            ))}
          </Rows>
        </>
      )}
      {instances === null || instances === "failed" ? (
        <>
          <SectionTitle>{t("server.public")}</SectionTitle>
          {instances === null ? (
            <View style={{ padding: 24 }}>
              <ActivityIndicator color={colors.accentText} />
            </View>
          ) : (
            <Hint>{t("server.loadFailed")}</Hint>
          )}
        </>
      ) : (
        <>
          {group(t("server.official"), true)}
          {group(t("server.community"), false)}
          {publics.some(({ url }) => !isOfficial(url)) && <Hint>{t("server.communityHint")}</Hint>}
        </>
      )}
      <SectionTitle>{t("server.own")}</SectionTitle>
      <Card style={styles.padded}>
        <Txt kind="headline">{t("server.address")}</Txt>
        <Field
          label={t("server.address")}
          placeholder="send.example.com"
          keyboardType="url"
          textContentType="URL"
          returnKeyType="go"
          value={address}
          onChangeText={setAddress}
          onSubmitEditing={() => void use(serverFrom(address), "own")}
        />
        <Button
          title={t("server.use")}
          busy={checking !== null && checking === serverFrom(address)}
          disabled={address.trim() === "" || checking !== null}
          onPress={() => void use(serverFrom(address), "own")}
        />
      </Card>
      {problemAt("own")}
      <Hint>{t("server.privacy")}</Hint>
    </>
  );
}
