import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Image, Share, StyleSheet, View } from "react-native";
import { copyText } from "@/lib/clipboard";
import { useConfigOf } from "@/lib/config";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { isOver, removeLink, type SavedLink } from "@/lib/links";
import { isAlbum } from "@/lib/names";
import { noted } from "@/lib/problems";
import { deleteShare } from "@/lib/transfer";
import { Action, Actions, Button, Hint, Icon, icons, Row, Rows, Txt } from "./index";
import { useLinkName } from "./link-row";
import { Sheet } from "./page";
import { PairSend } from "./pair-send";
import { FilesPreview, Hero, HeroSign } from "./preview";
import { Qr } from "./qr";
import { LIMITS } from "./share-options";
import { isIOS, useColors } from "./theme";

/** A link: what is in it, the ways to pass it on, and how much of it is left. */
export function LinkSheet({ link, fresh = false }: { link: SavedLink; fresh?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const name = useLinkName()(link);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"link" | "code" | "pair">("link");
  const canPair = useConfigOf(link.server)?.pairEnabled ?? false;
  // The clock of the moment the sheet opened, so a render stays pure.
  const [openedAt] = useState(() => Date.now());
  const over = isOver(link, openedAt);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const forget = async () => {
    if (router.canGoBack()) router.back();
    await removeLink(link.id);
  };
  const remove = async () => {
    setBusy(true);
    try {
      if (!over) await noted("delete-link", () => deleteShare(link));
    } catch {
      setBusy(false);
      askToForget();
      return;
    }
    await forget();
  };
  /** A server may be gone for good, and its links should not stay for as long as they last. */
  const askToForget = () =>
    Alert.alert(t("link.keptTitle"), t("link.keptText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("link.onlyHere"), style: "destructive", onPress: () => void forget() },
      { text: t("common.retry"), onPress: () => void remove() },
    ]);
  const ask = () =>
    Alert.alert(t("link.deleteTitle"), t("link.deleteText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void remove() },
    ]);

  if (view === "pair") {
    return (
      <Sheet title={t("pair.send")}>
        <PairSend
          server={link.server}
          link={link.url}
          hasPassword={link.hasPassword}
          onClose={() => setView("link")}
        />
      </Sheet>
    );
  }
  if (view === "code") {
    return (
      <Sheet title={t("link.qr")}>
        <View style={{ alignSelf: "center", paddingVertical: 12 }}>
          <Qr text={link.url} size={250} label={t("link.qr")} />
        </View>
        <Txt color="muted" style={{ textAlign: "center" }}>
          {name}
        </Txt>
        <Button kind="plain" title={t("pair.back")} onPress={() => setView("link")} />
      </Sheet>
    );
  }
  const { label, icon } = LIMITS[link.type];
  const time = timeLeft(link.expiresAt, openedAt);
  const used = link.used ?? 0;
  const picture =
    link.preview && (link.names.length === 1 || isAlbum(link.names)) ? (
      <Image
        source={{ uri: link.preview }}
        resizeMode="cover"
        style={StyleSheet.absoluteFill}
        accessibilityIgnoresInvertColors
      />
    ) : (
      <HeroSign>
        {link.type === "note" ? (
          <Icon name={icons.note} size={48} color={colors.accentText} />
        ) : (
          <FilesPreview files={link.names.map((name) => ({ name }))} />
        )}
      </HeroSign>
    );
  return (
    <Sheet
      hero={
        <Hero
          picture={picture}
          title={fresh ? t("link.ready") : name}
          detail={[fresh && name, formatBytes(link.size), hostOf(link.server)]
            .filter(Boolean)
            .join(", ")}
        />
      }
    >
      {over ? (
        <>
          <Hint center>{t(link.gone ? "link.gone" : "link.expired")}</Hint>
          <Button
            kind="danger"
            title={t("link.forget")}
            icon={icons.trash}
            busy={busy}
            onPress={() => void remove()}
          />
        </>
      ) : (
        <>
          <Button
            title={t("link.share")}
            icon={icons.share}
            onPress={() => void Share.share(isIOS ? { url: link.url } : { message: link.url })}
          />
          <Actions>
            <Action
              icon={copied ? icons.check : icons.copy}
              label={t(copied ? "common.copied" : "link.copy")}
              onPress={() => {
                void copyText(link.url).then(() => {
                  setCopied(true);
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                });
              }}
            />
            <Action icon={icons.qr} label={t("link.qr")} onPress={() => setView("code")} />
            {canPair && (
              <Action
                icon={icons.devices}
                label={t("link.toDevice")}
                onPress={() => setView("pair")}
              />
            )}
            <Action
              danger
              icon={icons.trash}
              label={t("common.delete")}
              busy={busy}
              onPress={ask}
            />
          </Actions>
          <Rows>
            <Row
              key="used"
              icon={icon}
              label={t(label)}
              value={link.limit > 0 ? t("receive.used", { used, max: link.limit }) : `${used}`}
            />
            <Row
              key="time"
              icon={icons.clock}
              label={t("send.expires")}
              value={time ? t("receive.in", { time }) : ""}
            />
          </Rows>
          {link.hasPassword && <Hint>{t("link.withPassword")}</Hint>}
        </>
      )}
    </Sheet>
  );
}
