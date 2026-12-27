import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Image } from "react-native";
import { formatBytes, timeLeft } from "@/lib/format";
import type { SavedLink } from "@/lib/links";
import { icons, INSET, ItemRow, Rows, Sign, styles } from "./index";
import { SmallPreview } from "./preview";

/** The name of a link in lists and titles. */
export function useLinkName() {
  const { t } = useTranslation();
  return (link: Pick<SavedLink, "type" | "names">) =>
    link.type === "note"
      ? t("common.note")
      : link.names.length === 1
        ? link.names[0]!
        : t("common.files", { count: link.names.length });
}

function LinkSign({ link }: { link: SavedLink }) {
  if (link.preview) {
    return (
      <Image source={{ uri: link.preview }} style={styles.sign} accessibilityIgnoresInvertColors />
    );
  }
  if (link.type === "note") return <Sign icon={icons.note} />;
  return <SmallPreview name={link.names[0] ?? ""} />;
}

/** Links with what is in them, and how much of each is left. */
export function LinkRows({ list, now }: { list: readonly SavedLink[]; now: number }) {
  const { t } = useTranslation();
  const router = useRouter();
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
    <Rows inset={INSET.item}>
      {list.map((link) => (
        <ItemRow
          key={link.id}
          sign={<LinkSign link={link} />}
          title={nameOf(link)}
          detail={detailOf(link)}
          onPress={() => router.push({ pathname: "/link/[id]", params: { id: link.id } })}
        />
      ))}
    </Rows>
  );
}
