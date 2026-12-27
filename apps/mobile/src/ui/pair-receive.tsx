import { useKeepAwake } from "expo-keep-awake";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { formatPairCode, pairCodeDigits } from "@skysend/crypto";
import type { ServerConfig } from "@skysend/transfer";
import { nextCodeInput } from "@web/pair-code-input";
import { hostOf } from "@/lib/format";
import { usePairReceiver } from "@/lib/pairing";
import { Button, Card, Field, Hint, icons, Notice, styles, Txt } from "./index";
import { MONO, useColors } from "./theme";

/** Receives a link with the code another device shows. Only a tap opens the link. */
export function PairReceive({
  server,
  config,
  opening,
  onOpen,
}: {
  server: string;
  config: ServerConfig;
  opening: boolean;
  onOpen: (link: string) => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const channelDigits = config.pairChannelDigits;
  const { state, submit, reset } = usePairReceiver(server, channelDigits);
  const [input, setInput] = useState("");
  const host = hostOf(server);

  if (!config.pairEnabled) return <Hint>{t("pair.off", { host })}</Hint>;

  if (state.phase === "connecting" || state.phase === "confirming") {
    const step = state.phase === "confirming" ? "wait" : "connect";
    return (
      <Card style={[styles.padded, local.waiting]}>
        <StayAwake />
        <ActivityIndicator color={colors.accentText} />
        <Txt kind="headline" style={local.center}>
          {t(`pair.${step}Title`)}
        </Txt>
        <Txt color="muted" style={local.center}>
          {t(`pair.${step}Text`)}
        </Txt>
        <Text style={[local.code, { color: colors.muted }]}>{state.code}</Text>
        <View style={local.wide}>
          <Button kind="plain" title={t("common.cancel")} onPress={reset} />
        </View>
      </Card>
    );
  }
  if (state.phase === "received") {
    const [address, key = ""] = hostOf(state.link).split("#");
    return (
      <Card style={styles.padded}>
        <Txt kind="headline" heading>
          {t("pair.received")}
        </Txt>
        <Txt color="muted" lines={2}>
          {address}#<Txt color="accentText">{key}</Txt>
        </Txt>
        <Button
          title={t("receive.open")}
          icon={icons.receive}
          busy={opening}
          onPress={() => onOpen(state.link)}
        />
        <Button
          kind="plain"
          title={t("pair.another")}
          onPress={() => {
            setInput("");
            reset();
          }}
        />
      </Card>
    );
  }
  const count = input.replace(/\D/g, "").length;
  const digits = pairCodeDigits(channelDigits);
  const example = formatPairCode(7, "8173509", channelDigits);
  const problem = count > digits ? "too_long" : state.problem;
  const go = () => count === digits && void submit(input);
  return (
    <>
      <Card style={styles.padded}>
        <Txt kind="headline">{t("pair.codeLabel")}</Txt>
        <Field
          label={t("pair.codeLabel")}
          placeholder={example}
          keyboardType="number-pad"
          autoComplete="off"
          value={input}
          onChangeText={(text) => setInput(nextCodeInput(input, text, channelDigits))}
          onSubmitEditing={go}
          style={local.input}
        />
        <Button title={t("pair.connect")} disabled={count !== digits} onPress={go} />
      </Card>
      {problem && (
        <Notice>
          {t(`pair.problems.${problem}`, {
            digits,
            example,
            host: state.expectedOrigin ? hostOf(state.expectedOrigin) : host,
          })}
        </Notice>
      )}
      <Hint>{t("pair.receiveHint", { host })}</Hint>
    </>
  );
}

/** A sleeping screen would end the attempt. */
function StayAwake() {
  useKeepAwake("pairing");
  return null;
}

const local = StyleSheet.create({
  waiting: { alignItems: "center", paddingTop: 28 },
  center: { textAlign: "center" },
  wide: { alignSelf: "stretch" },
  code: { fontFamily: MONO, fontSize: 17 },
  input: {
    fontFamily: MONO,
    fontSize: 26,
    fontWeight: "600",
    minHeight: 64,
    textAlign: "center",
  },
});
