import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { generateEd25519KeyPair, generateRSAKeyPair } from "@web/ssh-keygen";
import { problemText } from "@/lib/problems";
import { Button, Hint, Icon, icons, INSET, Rows, styles, tap, Txt } from "@/ui";
import { LabeledInput } from "@/ui/inputs";
import { Sheet } from "@/ui/page";
import { useColors } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

const KINDS = [
  { algorithm: "ed25519", name: "Ed25519", detail: "note.keyModern" },
  { algorithm: "rsa", name: "RSA 4096", detail: "note.keyOld" },
] as const;

/** Makes a key pair for a block of the note, in place of what is in it. */
export default function NoteKey() {
  const { t } = useTranslation();
  const router = useRouter();
  const { draft, edit } = useDraft("sshkey");
  const [algorithm, setAlgorithm] = useState<"ed25519" | "rsa">("ed25519");
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  if (!draft) return null;

  const generate = async () => {
    setBusy(true);
    try {
      const made =
        algorithm === "ed25519"
          ? await generateEd25519KeyPair(comment, passphrase || undefined)
          : await generateRSAKeyPair(4096, comment, passphrase || undefined);
      // Never quietly without the passphrase that was asked for.
      if (made.extrasDropped) throw new Error("The key could not take the comment and passphrase");
      const { publicKey, privateKey } = made;
      edit((old) => ({ ...old, publicKey, privateKey, passphrase, made: true, leftOut: [] }));
      router.back();
    } catch (err) {
      setBusy(false);
      Alert.alert(t("transfer.failed"), problemText(err));
    }
  };

  return (
    <Sheet title={t("note.keyMake")}>
      <View style={local.kinds} accessibilityRole="radiogroup">
        {KINDS.map((kind) => (
          <KindCard
            key={kind.algorithm}
            name={kind.name}
            detail={t(kind.detail)}
            chosen={kind.algorithm === algorithm}
            disabled={busy}
            onPress={() => setAlgorithm(kind.algorithm)}
          />
        ))}
      </View>
      <Rows inset={INSET.plain}>
        <LabeledInput
          key="comment"
          label={t("note.comment")}
          placeholder="lena@laptop"
          autoCapitalize="none"
          autoCorrect={false}
          value={comment}
          onChangeText={setComment}
        />
        <LabeledInput
          key="passphrase"
          mono
          label={t("note.passphraseOptional")}
          placeholder={t("note.enter")}
          textContentType="oneTimeCode"
          autoComplete="off"
          value={passphrase}
          onChangeText={setPassphrase}
        />
      </Rows>
      <Button title={t("note.keyGenerate")} busy={busy} onPress={() => void generate()} />
      <Hint center>{t("note.keyHere")}</Hint>
    </Sheet>
  );
}

function KindCard({
  name,
  detail,
  chosen,
  disabled,
  onPress,
}: {
  name: string;
  detail: string;
  chosen: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ checked: chosen, disabled }}
      style={({ pressed }) => [
        local.kind,
        { backgroundColor: colors.card, borderColor: chosen ? colors.accent : "transparent" },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.grow}>
        <Txt kind="headline">{name}</Txt>
        <Txt kind="label" color="muted">
          {detail}
        </Txt>
      </View>
      {chosen && <Icon name={icons.check} size={22} color={colors.accentText} />}
    </Pressable>
  );
}

const local = StyleSheet.create({
  kinds: { gap: 10 },
  kind: {
    minHeight: 76,
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: 2,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
});
