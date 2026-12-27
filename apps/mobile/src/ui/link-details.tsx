import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Share, Text, View } from "react-native";
import { useConfigOf } from "@/lib/config";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import type { SavedLink } from "@/lib/links";
import { Button, icons, Txt } from "./index";
import { PairSend } from "./pair-send";
import { Qr } from "./qr";
import { isIOS, useColors } from "./theme";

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

/** A link with its QR code and the ways to pass it on. */
export function LinkDetails({ link }: { link: SavedLink }) {
  const { t } = useTranslation();
  const colors = useColors();
  const nameOf = useLinkName();
  const [copied, setCopied] = useState(false);
  const [pairing, setPairing] = useState(false);
  const canPair = useConfigOf(link.server)?.pairEnabled ?? false;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const [address, key = ""] = hostOf(link.url).split("#");
  const time = link.gone ? null : timeLeft(link.expiresAt);
  const limit = !time
    ? t(link.gone ? "link.gone" : "link.expired")
    : link.limit === 0
      ? t("link.limitTime", { time })
      : t(link.type === "file" ? "link.limitFiles" : "link.limitNote", { time, count: link.limit });

  if (pairing) {
    return (
      <PairSend
        server={link.server}
        link={link.url}
        hasPassword={link.hasPassword}
        onClose={() => setPairing(false)}
      />
    );
  }
  const summary = (
    <Txt kind="label" color="muted">
      {t("link.summary", { what: nameOf(link), size: formatBytes(link.size) })} {limit}
      {link.hasPassword ? ` ${t("link.withPassword")}` : ""}
    </Txt>
  );
  // A link that opens nothing is not worth passing on.
  if (time === null) return summary;
  return (
    <View style={{ gap: 16 }}>
      <View style={{ alignSelf: "center" }}>
        <Qr text={link.url} size={184} label={t("link.qr")} />
      </View>
      <Text
        numberOfLines={2}
        style={{
          fontSize: 15,
          lineHeight: 21,
          color: colors.muted,
          backgroundColor: colors.page,
          borderRadius: 18,
          borderCurve: "continuous",
          overflow: "hidden",
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}
      >
        {address}#<Text style={{ color: colors.accentText, fontWeight: "600" }}>{key}</Text>
      </Text>
      <View style={{ gap: 10 }}>
        <Button
          title={t("link.share")}
          icon={icons.share}
          onPress={() => void Share.share(isIOS ? { url: link.url } : { message: link.url })}
        />
        <Button
          kind="plain"
          title={copied ? t("common.copied") : t("link.copy")}
          icon={copied ? icons.check : icons.copy}
          onPress={() => {
            void Clipboard.setStringAsync(link.url).then(() => {
              setCopied(true);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            });
          }}
        />
        {canPair && (
          <Button
            kind="plain"
            title={t("pair.send")}
            icon={icons.devices}
            onPress={() => setPairing(true)}
          />
        )}
      </View>
      {summary}
    </View>
  );
}
