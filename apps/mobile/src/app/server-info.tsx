import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Linking, StyleSheet, View } from "react-native";
import type { QuotaStatus, ServerConfig } from "@skysend/transfer";
import { apiFor } from "@/lib/api";
import { CONNECT_MS, withTimeout } from "@/lib/bytes";
import { misfitInList, misfitOf, misfitText, waiting, type Misfit } from "@/lib/fitting";
import { formatBytes, formatSpan, hostOf, timeLeft } from "@/lib/format";
import { limitsOf, neededFor, type Limits } from "@/lib/limits";
import { offline } from "@/lib/network";
import { safeUrl } from "@/lib/notes";
import { quotaAt } from "@/lib/quota";
import { inspected, instanceOf, noteSilence } from "@/lib/servers";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Hint,
  Icon,
  icons,
  INSET,
  Notice,
  Row,
  Rows,
  SectionTitle,
  styles,
  Txt,
} from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { Sheet } from "@/ui/page";
import { Bar } from "@/ui/server-card";
import { ServerSign, useInstances, useKind } from "@/ui/servers";
import { useColors } from "@/ui/theme";
import { useConnect } from "@/ui/use-connect";
import { useNow } from "@/ui/use-now";

const DAY = 86_400;
const NEEDED = {
  files: "server.neededFiles",
  notes: "server.neededNotes",
  everything: "server.needed",
} as const;
const PASSWORD = { ...NEEDED, nothing: "server.optional" } as const;
const SIGN_IN = { ...NEEDED, nothing: "server.notNeeded" } as const;
/** In place of what the server has not said yet. */
const OPEN = "…";

interface Quotas {
  file: QuotaStatus | null;
  note: QuotaStatus | null;
}

/** Asks a server for what it takes. The person tapped on its button for that, never earlier. */
function useAnswer(server: string) {
  const noNetwork = useStore(offline);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [quotas, setQuotas] = useState<Quotas | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (noNetwork) return;
    let live = true;
    const ask = async () => {
      const answer = await withTimeout(apiFor(server).fetchConfig(), CONNECT_MS).catch(() => null);
      noteSilence(server, answer === null);
      if (!live) return;
      setConfig(answer);
      setFailed(answer === null);
      if (!answer) return;
      void withTimeout(apiFor(server).fetchVersion()).then(
        (known) => live && setVersion(known ?? null),
        () => {},
      );
      const [file, note] = await Promise.all([
        quotaAt(server, answer, "file"),
        quotaAt(server, answer, "note"),
      ]);
      if (live) setQuotas({ file, note });
    };
    void ask();
    return () => {
      live = false;
    };
  }, [server, noNetwork, tries]);
  const again = () => {
    setFailed(false);
    setTries(tries + 1);
  };
  return { config, quotas, version, failed, again };
}

/** The limits of a server, from the public list at once and then from the server itself. */
export default function ServerInfo() {
  // It stays the same one while the sheet closes.
  const [server] = useState(() => inspected.get());
  return server && <Info server={server} />;
}

function Info({ server }: { server: string }) {
  const { t } = useTranslation();
  const colors = useColors();
  const kind = useKind()(server);
  const list = useInstances();
  const what = useStore(waiting);
  const noNetwork = useStore(offline);
  const inUse = useStore(settings).server === server;
  const { config, quotas, version, failed, again } = useAnswer(server);
  const { checking, take } = useConnect();
  const instance = instanceOf(server, list);
  const limits = limitsOf(config, instance);
  const host = hostOf(server);

  const misfit =
    what && config && quotas
      ? misfitOf(what, config, quotas[what.kind]?.remaining ?? null)
      : misfitInList(what, instance);
  const contact = instance?.contact && safeUrl(instance.contact.url);
  const privacy = config?.customPrivacy ? safeUrl(config.customPrivacy) : null;
  const known = version ?? instance?.version;
  return (
    <Sheet title={t("server.limits")}>
      <OfflineNotice />
      <View style={local.who}>
        <ServerSign url={server} chosen={inUse} />
        <View style={styles.grow}>
          <Txt kind="headline">{host}</Txt>
          <Txt kind="label" color="muted">
            {kind}
          </Txt>
        </View>
      </View>
      {failed && (
        <Notice>
          {[`${t("send.offline", { host })}.`, limits && t("server.fromList")]
            .filter(Boolean)
            .join(" ")}
        </Notice>
      )}
      {misfit && !inUse && <Notice>{misfitText(misfit, t)}</Notice>}
      {limits ? (
        <Files
          limits={limits.file}
          quota={quotas?.file ?? null}
          misfit={!inUse && what?.kind === "file" ? misfit : null}
        />
      ) : (
        !failed &&
        !noNetwork && (
          <View style={local.asking}>
            <ActivityIndicator size="large" color={colors.accentText} />
            <Txt color="muted" style={styles.center}>
              {t("offline.connecting", { host })}
            </Txt>
          </View>
        )
      )}
      {inUse ? (
        <Button
          kind="plain"
          icon={icons.check}
          title={t("server.inUse")}
          disabled
          onPress={() => {}}
        />
      ) : failed ? (
        <Button title={t("common.retry")} onPress={again} />
      ) : (
        <Button
          title={t("server.use")}
          busy={checking !== null}
          // One the list calls down may be back, which its answer shows.
          disabled={misfit !== null || (!config && instance?.online !== true)}
          onPress={() => take(server)}
        />
      )}
      {limits && <Notes limits={limits.note} />}
      {(config || known || contact) && (
        <>
          <SectionTitle>{t("server.title")}</SectionTitle>
          <Rows inset={INSET.plain}>
            {config && (
              <Row
                key="password"
                label={t("common.password")}
                value={t(PASSWORD[neededFor(config, "password")])}
              />
            )}
            {config && (
              <Row
                key="signIn"
                label={t("server.signIn")}
                value={t(SIGN_IN[neededFor(config, "signIn")])}
              />
            )}
            {known && <Row key="version" label={t("server.version")} value={known} />}
            {contact && <Outside key="contact" label={t("server.contact")} url={contact} />}
            {privacy && <Outside key="privacy" label={t("settings.privacy")} url={privacy} />}
          </Rows>
        </>
      )}
    </Sheet>
  );
}

/** The words for the limits, `OPEN` for one that nobody told yet. */
function useWords() {
  const { t } = useTranslation();
  const known = (value: number | undefined, text: (value: number) => string) =>
    value === undefined ? OPEN : text(value);
  return {
    size: (value?: number) => known(value, formatBytes),
    count: (value?: number) =>
      known(value, (count) => (count === 0 ? t("send.unlimited") : count.toLocaleString())),
    span: (value?: number) => known(value, formatSpan),
    perDay: ({ perDay, window }: { perDay?: number; window?: number }) =>
      known(perDay, (bytes) => {
        const size = formatBytes(bytes);
        if (bytes === 0) return t("send.unlimited");
        return !window || window === DAY
          ? t("server.perDay", { size })
          : `${size} / ${formatSpan(window)}`;
      }),
  };
}

function Files({
  limits,
  quota,
  misfit,
}: {
  limits: Limits["file"];
  quota: QuotaStatus | null;
  misfit: Misfit | null;
}) {
  const { t } = useTranslation();
  const words = useWords();
  const now = useNow(30_000);
  if (!limits) return <Hint>{t("send.offFiles")}</Hint>;
  const time = quota?.resetsAt && timeLeft(quota.resetsAt, now);
  return (
    <>
      <View style={local.tiles}>
        <View style={styles.tiles}>
          <Limit
            label={t("server.size")}
            value={words.size(limits.size)}
            wrong={misfit?.key === "problem.tooLarge"}
          />
          <Limit
            label={t("server.files")}
            value={words.count(limits.count)}
            wrong={misfit?.key === "problem.tooMany"}
          />
        </View>
        <View style={styles.tiles}>
          <Limit
            label={t("server.valid")}
            value={words.span(limits.expiry)}
            wrong={misfit?.key === "send.expires"}
          />
          <Limit
            label={t("send.downloads")}
            value={words.count(limits.uses)}
            wrong={misfit?.key === "send.downloads"}
          />
        </View>
      </View>
      <Card style={local.quota}>
        <View style={local.line}>
          <Txt>{t("server.quota")}</Txt>
          <Txt color="muted">{words.perDay(limits)}</Txt>
        </View>
        {quota && (
          <>
            <Bar quota={quota} />
            <View style={local.line}>
              <Txt kind="small" color={quota.remaining <= 0 ? "danger" : "muted"}>
                {`${formatBytes(quota.used)} / ${formatBytes(quota.limit)}`}
              </Txt>
              {time && (
                <Txt kind="small" color="muted">
                  {t("quota.resetsIn", { time })}
                </Txt>
              )}
            </View>
          </>
        )}
      </Card>
    </>
  );
}

function Notes({ limits }: { limits: Limits["note"] }) {
  const { t } = useTranslation();
  const words = useWords();
  return (
    <>
      <SectionTitle>{t("settings.notes")}</SectionTitle>
      {limits ? (
        <Rows inset={INSET.plain}>
          <Row key="size" label={t("server.size")} value={words.size(limits.size)} />
          <Row key="valid" label={t("server.valid")} value={words.span(limits.expiry)} />
          <Row key="views" label={t("send.views")} value={words.count(limits.uses)} />
          {!!limits.perDay && (
            <Row key="quota" label={t("server.quota")} value={words.perDay(limits)} />
          )}
        </Rows>
      ) : (
        <Hint>{t("send.offNote")}</Hint>
      )}
    </>
  );
}

/** One of the limits that matter most. `wrong` for the one that rules the server out. */
function Limit({ label, value, wrong }: { label: string; value: string; wrong: boolean }) {
  const colors = useColors();
  return (
    <Card
      style={[
        styles.grow,
        local.limit,
        { borderColor: wrong ? colors.warning : "transparent", borderWidth: 2 },
      ]}
    >
      <View accessible accessibilityLabel={`${label}, ${value}`}>
        <Txt kind="section" color={wrong ? "warning" : "text"}>
          {value}
        </Txt>
        <Txt kind="label" color="muted">
          {label}
        </Txt>
      </View>
    </Card>
  );
}

/** Opens an address of the operator in the browser. */
function Outside({ label, url }: { label: string; url: string }) {
  const colors = useColors();
  return (
    <Row
      label={label}
      after={<Icon name={icons.outside} size={18} color={colors.muted} />}
      onPress={() => void Linking.openURL(url).catch(() => {})}
    />
  );
}

const local = StyleSheet.create({
  who: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 4 },
  asking: { alignItems: "center", gap: 14, paddingVertical: 48, paddingHorizontal: 24 },
  tiles: { gap: 12 },
  limit: { paddingHorizontal: 14, paddingVertical: 10 },
  quota: { paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: 12,
    rowGap: 2,
  },
});
