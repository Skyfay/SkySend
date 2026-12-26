import * as Clipboard from "expo-clipboard";
import { useKeepAwake } from "expo-keep-awake";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { PairDevice } from "@skysend/crypto";
import { PAIR_CODE_MS, PAIR_MAX_FAILURES } from "@skysend/transfer";
import { hostOf } from "@/lib/format";
import { usePairSender } from "@/lib/pairing";
import { Button, icons, Notice, Txt } from "./index";
import { MONO, useColors } from "./theme";

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function clock(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Hands a link to another device: the code, the question whether it may have it, and the end. */
export function PairSend({
  server,
  link,
  hasPassword,
  onClose,
}: {
  server: string;
  link: string;
  hasPassword: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const now = useNow();
  const pair = usePairSender(server, link);
  const [copied, setCopied] = useState(false);
  // A sleeping screen would let the code run out.
  useKeepAwake("pairing");
  const { view } = pair;
  // A newer client can name what this version does not know.
  const nameOf = ({ browser, system }: PairDevice) =>
    t("pair.deviceOn", {
      browser: t(`pair.browsers.${browser === "unknown" ? "other" : browser}`),
      system: t(`pair.systems.${system === "unknown" ? "other" : system}`),
    });

  if (view.phase === "starting" || view.phase === "sending") {
    return (
      <View style={local.waiting}>
        <ActivityIndicator color={colors.accentText} />
        <Txt kind="headline">{t(view.phase === "sending" ? "pair.sending" : "pair.starting")}</Txt>
      </View>
    );
  }
  if (view.phase === "confirm") {
    return (
      <View style={local.stack}>
        <Txt kind="headline" heading>
          {t("pair.confirmTitle")}
        </Txt>
        <Txt color="muted">{t("pair.confirmText", { device: nameOf(view.device) })}</Txt>
        <Button title={t("pair.sendLink")} icon={icons.send} onPress={pair.confirm} />
        <Button kind="danger" title={t("pair.reject")} onPress={pair.reject} />
        <Txt kind="small" color="muted">
          {t("pair.autoReject", { time: clock(view.confirmBy - now) })}
        </Txt>
      </View>
    );
  }
  if (view.phase === "end") {
    const again = view.end !== "sent" && view.end !== "rejected";
    return (
      <View style={local.stack}>
        <Txt kind="headline" heading>
          {t(`pair.end.${view.end}.title`)}
        </Txt>
        <Txt color="muted">{t(`pair.end.${view.end}.text`)}</Txt>
        {again && <Button title={t("pair.again")} icon={icons.refresh} onPress={pair.restart} />}
        <Button kind="plain" title={t("pair.back")} onPress={onClose} />
      </View>
    );
  }
  const left = view.expiresAt - now;
  return (
    <View style={local.stack}>
      <Txt kind="headline" heading>
        {t("pair.enter")}
      </Txt>
      {pair.failures > 0 && (
        <Notice>{t("pair.wrongAttempt", { count: pair.failures, max: PAIR_MAX_FAILURES })}</Notice>
      )}
      <View style={[local.code, { backgroundColor: colors.page }]}>
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          accessibilityLabel={`${t("pair.code")} ${view.code}`}
          style={[local.digits, { color: colors.text }]}
        >
          {view.code}
        </Text>
        <View style={[local.track, { backgroundColor: colors.fill }]}>
          <View
            style={[
              local.bar,
              {
                backgroundColor: colors.accent,
                width: `${Math.max(0, Math.min(1, left / PAIR_CODE_MS)) * 100}%`,
              },
            ]}
          />
        </View>
        <Txt kind="label" color="muted" style={local.center}>
          {view.connecting ? t("pair.connecting") : t("pair.valid", { time: clock(left) })}
        </Txt>
      </View>
      <Txt color="muted">{t("pair.codeHint", { address: `${hostOf(server)}/pair` })}</Txt>
      {hasPassword && <Txt color="muted">{t("pair.passwordHint")}</Txt>}
      <View style={local.buttons}>
        <View style={local.half}>
          <Button
            kind="plain"
            title={t("pair.newCode")}
            icon={icons.refresh}
            disabled={view.connecting}
            onPress={pair.newCode}
          />
        </View>
        <View style={local.half}>
          <Button
            kind="plain"
            title={t(copied ? "common.copied" : "link.copy")}
            icon={copied ? icons.check : icons.copy}
            onPress={() => void Clipboard.setStringAsync(view.code).then(() => setCopied(true))}
          />
        </View>
      </View>
      <Button kind="plain" title={t("pair.back")} onPress={onClose} />
      <Txt kind="small" color="muted">
        {t("pair.secure")}
      </Txt>
    </View>
  );
}

const local = StyleSheet.create({
  stack: { gap: 14 },
  waiting: { minHeight: 200, alignItems: "center", justifyContent: "center", gap: 14 },
  code: { borderRadius: 22, borderCurve: "continuous", padding: 18, gap: 14 },
  digits: { fontFamily: MONO, fontSize: 36, fontWeight: "700", textAlign: "center" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  bar: { height: 6, borderRadius: 3 },
  center: { textAlign: "center" },
  buttons: { flexDirection: "row", gap: 10 },
  half: { flex: 1 },
});
