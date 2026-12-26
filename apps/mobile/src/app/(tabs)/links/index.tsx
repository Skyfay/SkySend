import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { formatBytes, timeLeft } from "@/lib/format";
import { links, type SavedLink } from "@/lib/links";
import { useStore } from "@/lib/store";
import { Card, Hint, Icon, icons, ItemRow, Page, Rows, SectionTitle, styles, Txt } from "@/ui";
import { useLinkName } from "@/ui/link-details";
import { useColors } from "@/ui/theme";

export default function Links() {
  const { t } = useTranslation();
  const list = useStore(links);
  const focused = useIsFocused();
  const [now, setNow] = useState(() => Date.now());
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

  if (list.length === 0) {
    return (
      <Page>
        <Card style={styles.padded}>
          <Txt kind="headline" heading>
            {t("links.empty")}
          </Txt>
          <Txt color="muted">{t("links.emptyText")}</Txt>
        </Card>
      </Page>
    );
  }
  const active = list.filter((link) => link.expiresAt > now);
  const expired = list.filter((link) => link.expiresAt <= now);
  return (
    <Page>
      {active.length > 0 && <Group title={t("links.active")} list={active} now={now} />}
      {expired.length > 0 && <Group title={t("links.expired")} list={expired} now={now} />}
      <Hint>{t("links.hint")}</Hint>
    </Page>
  );
}

function Group({ title, list, now }: { title: string; list: SavedLink[]; now: number }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const nameOf = useLinkName();
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Rows>
        {list.map((link) => {
          const time = timeLeft(link.expiresAt, now);
          return (
            <ItemRow
              key={link.id}
              icon={link.type === "note" ? icons.note : icons.file}
              title={nameOf(link)}
              detail={formatBytes(link.size) + (time ? `, ${t("links.left", { time })}` : "")}
              onPress={() => router.push({ pathname: "/link/[id]", params: { id: link.id } })}
              after={
                <View style={{ paddingRight: 8 }}>
                  <Icon name={icons.next} size={14} color={colors.muted} />
                </View>
              }
            />
          );
        })}
      </Rows>
    </>
  );
}
