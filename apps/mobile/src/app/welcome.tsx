import { useRouter } from "expo-router";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { hostOf } from "@/lib/format";
import { instances } from "@/lib/instances";
import { kindOfServer, selected } from "@/lib/servers";
import { markIntroSeen, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Icon,
  icons,
  INSET,
  Radio,
  Rows,
  SectionTitle,
  Sign,
  styles,
  SwitchRow,
  tap,
  Txt,
} from "@/ui";
import { Intro } from "@/ui/intro";
import { OfflineNotice } from "@/ui/no-server";
import { TabPage } from "@/ui/page";
import { OtherServers, useInstances, useServerRows, useServersOf } from "@/ui/servers";
import { isIOS, useColors } from "@/ui/theme";
import { useConnect } from "@/ui/use-connect";

/** The start without a fixed server. Choosing one brings up the tabs. */
export default function Welcome() {
  const { t } = useTranslation();
  const { introSeen } = useStore(settings);
  if (!introSeen) return <Intro last={t("send.chooseServer")} onDone={markIntroSeen} />;
  return <Choice />;
}

function Choice() {
  const { t } = useTranslation();
  const { servers } = useStore(settings);
  const list = useInstances();
  const [always, setAlways] = useState(false);
  const { checking, connect } = useConnect();
  // The one used last until someone selects another. On the first start nothing is selected, so
  // everyone decides for themselves who gets their files.
  const own = servers[0]?.url;
  const choice = useStore(selected) ?? own ?? null;
  return (
    <TabPage
      glow
      title={t("server.welcome")}
      footer={
        <>
          <Card>
            <SwitchRow label={t("server.always")} value={always} onChange={setAlways} />
          </Card>
          <Button
            title={t(choice === null ? "send.chooseServer" : "server.start")}
            busy={checking !== null}
            disabled={choice === null}
            onPress={() => choice && connect(choice, always)}
          />
        </>
      }
    >
      <OfflineNotice />
      {own ? <KnownServers choice={choice} /> : <FirstServer choice={choice} list={list} />}
    </TabPage>
  );
}

function select(url: string) {
  tap();
  selected.set(url);
}

const markOf = (choice: string | null) =>
  function Mark(url: string) {
    return (
      <View style={local.end}>
        <Radio on={url === choice} />
      </View>
    );
  };

/** For whoever used a server before. */
function KnownServers({ choice }: { choice: string | null }) {
  const { t } = useTranslation();
  const known = useStore(settings).servers.map(({ url }) => url);
  const list = useStore(instances);
  // One from the sheets joins the list, so it shows what was selected. The community has its rows.
  const joins =
    choice !== null && !known.includes(choice) && kindOfServer(choice, list) !== "community";
  const shown = joins ? [...known, choice] : known;
  const rows = useServerRows({
    checking: null,
    mark: markOf(choice),
    selected: choice,
    onTake: select,
  });
  return (
    <>
      <SectionTitle>{t("server.yours")}</SectionTitle>
      <Rows inset={INSET.item}>{rows(shown)}</Rows>
      <OtherServers
        checking={null}
        shown={shown}
        choice={choice}
        mark={markOf(choice)}
        onTake={select}
      />
    </>
  );
}

/** For the first start: who runs the servers there are, with nothing selected. */
function FirstServer({
  choice,
  list,
}: {
  choice: string | null;
  list: ReturnType<typeof useInstances>;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const kind = choice && kindOfServer(choice, list);
  const props = { checking: null, shown: [], choice, mark: markOf(choice), onTake: select };
  const official = useServersOf("official", props);
  const community = useServersOf("community", props);
  return (
    <>
      <Txt color="muted" style={{ marginTop: -8 }}>
        {t("server.welcomeText")}
      </Txt>
      {official.rows.length > 0 && <Group {...official} on={kind === "official"} />}
      {(list === null || community.rows.length > 0) && (
        <Group {...community} loading={list === null} on={kind === "community"} />
      )}
      <OwnServer
        // Without the list nobody knows who runs it, and it was typed in.
        host={kind === "own" || (choice && !kind) ? hostOf(choice!) : null}
        onPress={() => router.push("/server-own")}
      />
    </>
  );
}

/** The servers of a kind in one card, with a frame when one of them is selected. */
function Group({
  title,
  by,
  rows,
  loading = false,
  on,
}: {
  title: string;
  by: string;
  rows: ReactElement[];
  loading?: boolean;
  on: boolean;
}) {
  const colors = useColors();
  return (
    <Rows
      inset={INSET.item}
      style={[local.way, { borderColor: on ? colors.accentText : colors.card }]}
      head={
        <View style={local.head}>
          <Txt kind="headline" heading>
            {title}
          </Txt>
          <Txt kind="label" color="muted">
            {by}
          </Txt>
        </View>
      }
    >
      {loading ? <ActivityIndicator color={colors.accentText} style={{ padding: 24 }} /> : rows}
    </Rows>
  );
}

/** The way to a server of your own, with its address once there is one. */
function OwnServer({ host, onPress }: { host: string | null; onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  const on = host !== null;
  return (
    <Card style={[local.way, { borderColor: on ? colors.accentText : colors.card }]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        android_ripple={{ color: colors.control }}
        style={({ pressed }) => [
          local.main,
          pressed && isIOS && { backgroundColor: colors.control },
        ]}
      >
        <Sign icon={icons.home} />
        <View style={[styles.grow, { gap: 2 }]}>
          <Txt kind="headline">{t("server.own")}</Txt>
          <Txt kind="label" color="muted">
            {t("server.ownText")}
          </Txt>
          {on && (
            <Txt kind="label" style={{ marginTop: 4 }}>
              {host}
            </Txt>
          )}
        </View>
        {on ? <Radio on /> : <Icon name={icons.next} size={14} color={colors.muted} />}
      </Pressable>
    </Card>
  );
}

const local = StyleSheet.create({
  end: { paddingRight: 8 },
  head: { gap: 2, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
  way: { borderWidth: 2 },
  main: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
});
