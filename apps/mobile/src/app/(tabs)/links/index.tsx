import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { formatBytes, timeLeft } from "@/lib/format";
import { refreshLinks } from "@/lib/link-status";
import { dismissLost, forgetLinks, isOver, links, linksProblem, type SavedLink } from "@/lib/links";
import { offline } from "@/lib/network";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Hint,
  Icon,
  icons,
  ItemRow,
  Notice,
  Page,
  Rows,
  SectionTitle,
  styles,
  TextButton,
  Txt,
} from "@/ui";
import { useLinkName } from "@/ui/link-details";
import { OfflineNotice } from "@/ui/no-server";
import { useColors } from "@/ui/theme";

/** Opening the tab asks the servers again, but not each time someone switches back and forth. */
const REFRESH_MS = 30_000;

export default function Links() {
  const { t } = useTranslation();
  const list = useStore(links);
  const noNetwork = useStore(offline);
  const focused = useIsFocused();
  const [now, setNow] = useState(() => Date.now());
  const [pulled, setPulled] = useState(false);
  const [complete, setComplete] = useState(true);
  const refreshedAt = useRef(0);

  const refresh = useCallback(async () => {
    refreshedAt.current = Date.now();
    setComplete(await refreshLinks().catch(() => false));
    setNow(Date.now());
  }, []);
  // The times stay right while the list is on screen.
  useEffect(() => {
    if (!focused) return;
    const update = () => setNow(Date.now());
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [focused, list]);
  useEffect(() => {
    if (!focused || noNetwork || Date.now() - refreshedAt.current < REFRESH_MS) return;
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [focused, noNetwork, refresh]);

  if (list.length === 0) {
    return (
      <Page>
        <ListProblem />
        <Card style={styles.padded}>
          <Txt kind="headline" heading>
            {t("links.empty")}
          </Txt>
          <Txt color="muted">{t("links.emptyText")}</Txt>
        </Card>
      </Page>
    );
  }
  const active = list.filter((link) => !isOver(link, now));
  const over = list.filter((link) => isOver(link, now));
  return (
    <Page
      refreshing={pulled}
      onRefresh={() => {
        setPulled(true);
        void refresh().finally(() => setPulled(false));
      }}
    >
      <OfflineNotice />
      <ListProblem />
      {active.length > 0 && <Group title={t("links.active")} list={active} now={now} />}
      {over.length > 0 && (
        <>
          <Group title={t("links.expired")} list={over} now={now} />
          <Button
            kind="plain"
            title={t("links.clear")}
            icon={icons.trash}
            onPress={() => void forgetLinks(over.map(({ id }) => id))}
          />
        </>
      )}
      {!complete && !noNetwork && <Hint danger>{t("links.incomplete")}</Hint>}
      <Hint>{t("links.hint")}</Hint>
    </Page>
  );
}

/** Says when the list cannot be read or saved, or when an old one was lost. */
function ListProblem() {
  const { t } = useTranslation();
  const problem = useStore(linksProblem);
  if (!problem) return null;
  if (problem === "waiting") return <Notice>{t("links.waiting")}</Notice>;
  return (
    <Card style={styles.padded}>
      <Txt kind="headline" heading>
        {t("links.lost")}
      </Txt>
      <Txt color="muted">{t("links.lostText")}</Txt>
      <TextButton title={t("links.lostOk")} onPress={dismissLost} />
    </Card>
  );
}

function Group({ title, list, now }: { title: string; list: SavedLink[]; now: number }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const nameOf = useLinkName();
  const detailOf = (link: SavedLink) => {
    const time = timeLeft(link.expiresAt, now);
    if (link.gone && time) return t("links.gone");
    const used = link.used ?? 0;
    const count = link.limit > 0 ? t("receive.used", { used, max: link.limit }) : `${used}`;
    return [
      time ? t("links.left", { time }) : formatBytes(link.size),
      link.used !== undefined &&
        `${t(link.type === "file" ? "send.downloads" : "send.views")}: ${count}`,
    ]
      .filter(Boolean)
      .join(", ");
  };
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Rows>
        {list.map((link) => (
          <ItemRow
            key={link.id}
            icon={link.type === "note" ? icons.note : icons.file}
            title={nameOf(link)}
            detail={detailOf(link)}
            onPress={() => router.push({ pathname: "/link/[id]", params: { id: link.id } })}
            after={
              <View style={{ paddingRight: 8 }}>
                <Icon name={icons.next} size={14} color={colors.muted} />
              </View>
            }
          />
        ))}
      </Rows>
    </>
  );
}
