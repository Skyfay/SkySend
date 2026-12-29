import { getLocales } from "expo-localization";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { hostOf } from "@/lib/format";
import type { PublicInstance } from "@/lib/instances";
import {
  communityOf,
  instanceOf,
  kindOfServer,
  limitsOf,
  nearest,
  officialOf,
  selected,
} from "@/lib/servers";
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
import { Flags, ServerSign, useInstances, useOtherWays, useServerRows } from "@/ui/servers";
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
  // The one used last, or the official one nearby, until someone selects another.
  const own = servers[0]?.url;
  const official = nearest(officialOf(list), getLocales()[0]?.regionCode);
  const choice = useStore(selected) ?? own ?? official?.url ?? null;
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
            title={t("server.start")}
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

/** For whoever used a server before. */
function KnownServers({ choice }: { choice: string | null }) {
  const { t } = useTranslation();
  const known = useStore(settings).servers.map(({ url }) => url);
  // One from the sheets joins the list, so it shows what was selected.
  const shown = choice && !known.includes(choice) ? [...known, choice] : known;
  const select = (url: string) => {
    tap();
    selected.set(url);
  };
  const rows = useServerRows({
    checking: null,
    mark: (url) => (
      <View style={local.end}>
        <Radio on={url === choice} />
      </View>
    ),
    selected: choice,
    onTake: select,
  });
  const ways = useOtherWays({ checking: null, shown, onTake: select });
  return (
    <>
      <SectionTitle>{t("server.yours")}</SectionTitle>
      <Rows inset={INSET.item}>{rows(shown)}</Rows>
      <SectionTitle>{t("server.other")}</SectionTitle>
      <Rows inset={INSET.item}>{ways}</Rows>
    </>
  );
}

/** For the first start: who runs the servers there are, with the official one selected. */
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
  const kind = choice && kindOfServer(choice, list);
  const officials = officialOf(list);
  const community = communityOf(list);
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
              {[hostOf(shown.url), limitsOf(shown, t).size].filter(Boolean).join(", ")}
            </Txt>
          }
          on={kind === "official"}
          radio
          onPress={() => {
            tap();
            selected.set(shown.url);
          }}
          below={
            others.length > 0 && (
              <OtherPlace others={others} onPress={() => router.push("/server-official")} />
            )
          }
        />
      )}
      <Way
        sign={kind === "community" ? <ServerSign url={choice!} /> : <Sign icon={icons.community} />}
        title={t("server.community")}
        text={t("server.communityBy")}
        more={
          kind === "community" ? (
            <Txt kind="label">{hostOf(choice!)}</Txt>
          ) : (
            community.length > 0 && (
              <View style={local.flags}>
                <Flags list={community} />
                <Txt kind="label" style={styles.grow}>
                  {t("server.choices", { count: community.length })}
                </Txt>
              </View>
            )
          )
        }
        on={kind === "community"}
        onPress={() => router.push("/server-community")}
      />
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
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Card style={[local.way, { borderColor: on ? colors.accentText : colors.card }]}>
      <Pressable
        onPress={onPress}
        accessibilityRole={radio ? "radio" : "button"}
        accessibilityState={radio ? { checked: on } : { selected: on }}
        android_ripple={{ color: colors.control }}
        style={({ pressed }) => [
          local.main,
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
  flags: { flexDirection: "row", alignItems: "center", gap: 8 },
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
