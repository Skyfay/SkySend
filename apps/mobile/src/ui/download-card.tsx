import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { isImage, isMedia, isVideo } from "@/lib/names";
import type { Received } from "@/lib/received";
import { Card, Chevron, Icon, icons, ItemRow, styles, Txt } from "./index";
import { Mosaic, SmallPreview } from "./preview";
import { useColors } from "./theme";

/** What a download is called: its file, or what and how many there are. */
export function useDownloadName() {
  const { t } = useTranslation();
  return ({ files }: Pick<Received, "files">) => {
    if (files.length === 1) return files[0]!.name;
    const all = (is: (name: string) => boolean) => files.every(({ name }) => is(name));
    const what = all(isImage) ? "photos" : all(isVideo) ? "videos" : "files";
    return t(`common.${what}`, { count: files.length });
  };
}

/** How large a download is and when it came. */
export function useDownloadDetail() {
  const { i18n } = useTranslation();
  return ({ id, size }: Received) => {
    const time = new Date(Number(id)).toLocaleString(i18n.language, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return `${formatBytes(size)}, ${time}`;
  };
}

/** One download in a list. Several photos and videos show side by side. */
export function DownloadCard({
  item,
  chosen,
  onChoose,
}: {
  item: Received;
  /** Set while downloads are chosen, a tap then marks this one. */
  chosen?: boolean;
  onChoose?: () => void;
}) {
  const router = useRouter();
  const title = useDownloadName()(item);
  const detail = useDownloadDetail()(item);
  const selecting = chosen !== undefined;
  const media = item.files.filter(({ name }) => isMedia(name));
  const press = () =>
    selecting ? onChoose?.() : router.push({ pathname: "/download/[id]", params: { id: item.id } });
  const end = <View style={styles.after}>{selecting ? <Mark on={chosen} /> : <Chevron />}</View>;
  if (media.length < 2) {
    const first = media[0] ?? item.files[0]!;
    return (
      <Card>
        <ItemRow
          sign={<SmallPreview uri={first.id} name={first.name} />}
          title={title}
          detail={detail}
          onPress={press}
          after={end}
        />
      </Card>
    );
  }
  return (
    <Pressable
      onPress={press}
      accessibilityRole={selecting ? "checkbox" : "button"}
      accessibilityState={selecting ? { checked: chosen } : undefined}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Card style={local.card}>
        <View style={local.head}>
          <View style={styles.grow}>
            <Txt kind="headline">{title}</Txt>
            <Txt kind="label" color="muted">
              {detail}
            </Txt>
          </View>
          {end}
        </View>
        <Mosaic files={media.map(({ id, name }) => ({ uri: id, name }))} height={190} />
      </Card>
    </Pressable>
  );
}

function Mark({ on }: { on: boolean }) {
  const colors = useColors();
  return (
    <View
      style={[
        local.mark,
        on
          ? { backgroundColor: colors.accent, borderColor: colors.accent }
          : { borderColor: colors.muted },
      ]}
    >
      {on && <Icon name={icons.check} size={14} color={colors.onAccent} />}
    </View>
  );
}

const local = StyleSheet.create({
  card: { padding: 12, gap: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 4 },
  mark: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
