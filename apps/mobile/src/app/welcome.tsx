import { getLocales } from "expo-localization";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { hostOf } from "@/lib/format";
import { instances, type PublicInstance } from "@/lib/instances";
import { instanceOf, kindOfServer, limitsOf, nearest, officialOf, selected } from "@/lib/servers";
import { markIntroSeen, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Chevron,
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
import { Flags, OtherServers, useCommunityRows, useInstances, useServerRows } from "@/ui/servers";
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
  const official = nearest(officialOf(list), getLocales()[0]?.regionCode);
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
      {own ? (
        <KnownServers choice={choice} />
      ) : (
        <FirstServer choice={choice} official={official} list={list} />
      )}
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
  official,
  list,
}: {
  choice: string | null;
  official: PublicInstance | undefined;
  list: ReturnType<typeof useInstances>;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const kind = choice && kindOfServer(choice, list);
  const officials = officialOf(list);
  const community = useCommunityRows({
    checking: null,
    shown: [],
    choice,
    mark: markOf(choice),
    onTake: select,
  });
  const shown = kind === "official" ? (instanceOf(choice!, list) ?? official) : official;
  const others = officials.filter(({ url }) => url !== shown?.url);
  return (
    <>
      <Txt color="muted" style={{ marginTop: -8 }}>
        {t("server.welcomeText")}
      </Txt>
      {shown && (
        <Way
          sign={<Sign icon={icons.server} flag={shown.flag} />}
          title={t("server.official")}
          text={t("server.officialBy")}
          more={
            <Txt kind="label">
              {shown.online
                ? [hostOf(shown.url), limitsOf(shown, t).size].filter(Boolean).join(", ")
                : t("server.silent")}
            </Txt>
          }
          on={kind === "official"}
          radio
          disabled={!shown.online}
          onPress={() => select(shown.url)}
          below={
            others.length > 0 && (
              <OtherPlace others={others} onPress={() => router.push("/server-official")} />
            )
          }
        />
      )}
      {(list === null || community.length > 0) && (
        <Rows
          inset={INSET.item}
          style={[
            local.way,
            { borderColor: kind === "community" ? colors.accentText : colors.card },
          ]}
          head={
            <View style={local.head}>
              <Txt kind="headline" heading>
                {t("server.community")}
              </Txt>
              <Txt kind="label" color="muted">
                {t("server.communityBy")}
              </Txt>
            </View>
          }
        >
          {list === null ? (
            <ActivityIndicator color={colors.accentText} style={{ padding: 24 }} />
          ) : (
            community
          )}
        </Rows>
      )}
      <Way
        sign={<Sign icon={icons.home} />}
        title={t("server.own")}
        text={t("server.ownText")}
        // Without the list nobody knows who runs it, and it was typed in.
        more={(kind === "own" || (choice && !kind)) && <Txt kind="label">{hostOf(choice!)}</Txt>}
        on={kind === "own" || (choice !== null && !kind)}
        onPress={() => router.push("/server-own")}
      />
    </>
  );
}

function OtherPlace({ others, onPress }: { others: PublicInstance[]; onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        local.place,
        { borderTopColor: colors.line },
        pressed && styles.pressed,
      ]}
    >
      <Txt kind="label" color="accentText" style={[styles.grow, { fontWeight: "600" }]}>
        {t("server.otherPlace")}
      </Txt>
      <Flags list={others} />
      <Chevron />
    </Pressable>
  );
}

/** One of the ways to a server, as a card with a frame when it is the selected one. */
function Way({
  sign,
  title,
  text,
  more,
  below,
  on,
  radio = false,
  disabled = false,
  onPress,
}: {
  sign: ReactNode;
  title: string;
  text: string;
  more?: ReactNode;
  /** A second place to tap, below the first one. */
  below?: ReactNode;
  on: boolean;
  /** A tap selects it. The others lead to a sheet first. */
  radio?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Card style={[local.way, { borderColor: on ? colors.accentText : colors.card }]}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole={radio ? "radio" : "button"}
        accessibilityState={radio ? { checked: on, disabled } : { selected: on }}
        android_ripple={{ color: colors.control }}
        style={({ pressed }) => [
          local.main,
          disabled && styles.dim,
          pressed && isIOS && { backgroundColor: colors.control },
        ]}
      >
        {sign}
        <View style={[styles.grow, { gap: 2 }]}>
          <Txt kind="headline">{title}</Txt>
          <Txt kind="label" color="muted">
            {text}
          </Txt>
          {more && <View style={{ marginTop: 4 }}>{more}</View>}
        </View>
        {radio || on ? (
          <Radio on={on} />
        ) : (
          <Icon name={icons.next} size={14} color={colors.muted} />
        )}
      </Pressable>
      {below}
    </Card>
  );
}

const local = StyleSheet.create({
  end: { paddingRight: 8 },
  head: { gap: 2, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
  way: { borderWidth: 2 },
  main: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
  place: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
