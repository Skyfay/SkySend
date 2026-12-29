import { Slider } from "@expo/ui/community/slider";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { calculateEntropy, generatePassword } from "@web/password-generator";
import { passwordLines, strengthOf } from "@/lib/password-parts";
import { Button, Card, Icon, icons, INSET, Rows, styles, SwitchRow, TextButton, Txt } from "@/ui";
import { Sheet } from "@/ui/page";
import { MONO, useColors } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

const START = { length: 20, uppercase: true, lowercase: true, numbers: true, symbols: true };

/** Suggests a password for a field of the note. */
export default function NotePassword() {
  const { t } = useTranslation();
  const router = useRouter();
  const index = Number(useLocalSearchParams<{ entry: string }>().entry);
  const { draft, edit } = useDraft("password");
  const [options, setOptions] = useState(START);
  const [password, setPassword] = useState(() => generatePassword(START));
  if (!draft) return null;
  const strength = strengthOf(calculateEntropy(options));
  const change = (part: Partial<typeof START>) => {
    const next = { ...options, ...part };
    setOptions(next);
    setPassword(generatePassword(next));
  };
  const use = () => {
    edit((old) => ({
      ...old,
      entries: old.entries.map((known, i) => (i === index ? { ...known, value: password } : known)),
    }));
    router.back();
  };
  return (
    <Sheet title={t("common.password")}>
      <Card style={local.card}>
        <Password text={password} />
        <View style={local.line}>
          <Strength level={strength} />
          <TextButton
            icon={icons.refresh}
            title={t("note.again")}
            onPress={() => setPassword(generatePassword(options))}
          />
        </View>
      </Card>
      <Rows inset={INSET.plain}>
        <View key="length" style={local.length}>
          <View style={local.line}>
            <Txt>{t("note.lengthLabel")}</Txt>
            <Txt color="muted">{t("note.length", { count: options.length })}</Txt>
          </View>
          <Length value={options.length} onChange={(length) => change({ length })} />
        </View>
        <SwitchRow
          key="uppercase"
          label={t("note.uppercase")}
          value={options.uppercase}
          onChange={(uppercase) => change({ uppercase })}
        />
        <SwitchRow
          key="numbers"
          label={t("note.numbers")}
          value={options.numbers}
          onChange={(numbers) => change({ numbers })}
        />
        <SwitchRow
          key="symbols"
          label={t("note.symbols")}
          value={options.symbols}
          onChange={(symbols) => change({ symbols })}
        />
      </Rows>
      <Button title={t("note.usePassword")} icon={icons.check} onPress={use} />
    </Sheet>
  );
}

function Length({ value, onChange }: { value: number; onChange: (length: number) => void }) {
  const colors = useColors();
  return (
    <Slider
      value={value}
      minimumValue={8}
      maximumValue={64}
      minimumTrackTintColor={colors.accent}
      maximumTrackTintColor={colors.control}
      thumbTintColor={colors.accent}
      onValueChange={(length) => {
        const whole = Math.round(length);
        if (whole !== value) onChange(whole);
      }}
      style={local.slider}
    />
  );
}

function Strength({ level }: { level: ReturnType<typeof strengthOf> }) {
  const { t } = useTranslation();
  const colors = useColors();
  const color = level === "weak" ? "danger" : level === "fair" ? "warning" : "accentText";
  return (
    <View style={[local.line, { gap: 8 }]}>
      <Icon name={icons.lock} size={16} color={colors[color]} />
      <Txt kind="label" color={color} style={local.strong}>
        {t(`note.strength.${level}`)}
      </Txt>
    </View>
  );
}

function Password({ text }: { text: string }) {
  const colors = useColors();
  const lines = passwordLines(text);
  const color = { letter: colors.text, digit: colors.digit, symbol: colors.symbol };
  return (
    <View accessible accessibilityLabel={[...text].join(" ")} style={styles.grow}>
      {lines.map((parts, i) => (
        <Text
          key={i}
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[local.password, lines.length > 2 && local.small]}
        >
          {parts.map((part, n) => (
            <Text key={n} style={{ color: color[part.kind] }}>
              {part.text}
            </Text>
          ))}
        </Text>
      ))}
    </View>
  );
}

const local = StyleSheet.create({
  card: { padding: 16, paddingTop: 26, paddingBottom: 8, gap: 14 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  length: { padding: 16, paddingBottom: 8, gap: 4 },
  slider: { height: 40, width: "100%" },
  strong: { fontWeight: "600" },
  password: {
    fontFamily: MONO,
    fontSize: 28,
    lineHeight: 38,
    fontWeight: "700",
    textAlign: "center",
  },
  small: { fontSize: 22, lineHeight: 30 },
});
