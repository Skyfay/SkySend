import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import { MAX_LABEL_LENGTH } from "@skysend/note-format";
import { generateEd25519KeyPair, generateRSAKeyPair, type SSHKeyPair } from "@web/ssh-keygen";
import { problemText } from "@/lib/problems";
import { Button, Card, icons, Rows, Sheet, styles, SwitchRow, TextButton, Txt } from "@/ui";
import { Chip, chips, CodeInput, LabeledInput, Segments } from "@/ui/inputs";
import { MONO } from "@/ui/theme";
import { useDraft } from "@/ui/use-draft";

const PARTS = ["publicKey", "privateKey", "passphrase"] as const;
type Part = (typeof PARTS)[number];
const NO_KEY = { publicKey: "", privateKey: "", passphrase: "" };

/** An SSH key, made here or pasted. */
export default function NoteKey() {
  const { t } = useTranslation();
  const router = useRouter();
  const { draft, edit, remove } = useDraft("sshkey");
  // A key that is there already shows as it is.
  const [paste, setPaste] = useState(Boolean(draft?.publicKey || draft?.privateKey));
  const [algorithm, setAlgorithm] = useState<"ed25519" | "rsa">("ed25519");
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [pair, setPair] = useState<SSHKeyPair | null>(null);
  const [parts, setParts] = useState<readonly Part[]>(PARTS);
  const [busy, setBusy] = useState(false);
  if (!draft) return null;

  /** Puts only the chosen parts of a generated key into the note. */
  const include = (made: SSHKeyPair, chosen: readonly Part[]) => {
    const all = { publicKey: made.publicKey, privateKey: made.privateKey, passphrase };
    edit((old) => ({
      ...old,
      ...NO_KEY,
      ...Object.fromEntries(chosen.map((part) => [part, all[part]])),
    }));
  };
  const clear = () => {
    setPair(null);
    edit((old) => ({ ...old, ...NO_KEY }));
  };
  const generate = async () => {
    setBusy(true);
    try {
      const made =
        algorithm === "ed25519"
          ? await generateEd25519KeyPair(comment, passphrase || undefined)
          : await generateRSAKeyPair(4096, comment, passphrase || undefined);
      // Never quietly without the passphrase that was asked for.
      if (made.extrasDropped) throw new Error("The key could not take the comment and passphrase");
      setPair(made);
      include(made, parts);
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title={t("note.types.sshkey")} done={t("common.done")}>
      <Rows>
        <LabeledInput
          key="label"
          label={t("note.blockTitle")}
          placeholder={t("note.types.sshkey")}
          maxLength={MAX_LABEL_LENGTH}
          value={draft.label ?? ""}
          onChangeText={(label) => edit((old) => ({ ...old, label }))}
        />
      </Rows>
      {!busy && (
        <Segments
          values={[t("note.keyGenerate"), t("note.keyPaste")]}
          index={paste ? 1 : 0}
          onIndex={(index) => {
            setPaste(index === 1);
            clear();
          }}
        />
      )}
      {paste ? (
        (["publicKey", "privateKey"] as const).map((part) => (
          <View key={part} style={{ gap: 6 }}>
            <Txt kind="label" color="muted" style={styles.hint}>
              {t(`note.${part}`)}
            </Txt>
            <CodeInput
              accessibilityLabel={t(`note.${part}`)}
              placeholder={part === "publicKey" ? "ssh-ed25519 AAAA…" : "-----BEGIN …"}
              value={draft[part]}
              onChangeText={(value) => edit((old) => ({ ...old, [part]: value }))}
              style={{ minHeight: 96 }}
            />
          </View>
        ))
      ) : pair ? (
        <>
          <Card style={[styles.padded, { gap: 4 }]}>
            <Txt kind="headline">{pair.algorithm === "rsa" ? "RSA 4096" : "Ed25519"}</Txt>
            <Txt kind="small" color="muted" style={{ fontFamily: MONO }}>
              {pair.fingerprint}
            </Txt>
          </Card>
          <Txt kind="label" color="muted" style={styles.hint}>
            {t("note.keyParts")}
          </Txt>
          <Rows>
            {PARTS.filter((part) => part !== "passphrase" || passphrase).map((part) => (
              <SwitchRow
                key={part}
                label={t(`note.${part}`)}
                value={parts.includes(part)}
                onChange={(on) => {
                  const next = PARTS.filter((known) =>
                    known === part ? on : parts.includes(known),
                  );
                  setParts(next);
                  include(pair, next);
                }}
              />
            ))}
          </Rows>
          <Button kind="plain" title={t("note.keyAgain")} icon={icons.refresh} onPress={clear} />
        </>
      ) : (
        <>
          <View style={chips}>
            <Chip
              label="Ed25519"
              on={algorithm === "ed25519"}
              onPress={() => setAlgorithm("ed25519")}
            />
            <Chip label="RSA 4096" on={algorithm === "rsa"} onPress={() => setAlgorithm("rsa")} />
          </View>
          <Rows>
            <LabeledInput
              key="comment"
              label={t("note.comment")}
              placeholder="lea@laptop"
              autoCapitalize="none"
              autoCorrect={false}
              value={comment}
              onChangeText={setComment}
            />
            <LabeledInput
              key="passphrase"
              mono
              label={t("note.passphraseOptional")}
              textContentType="oneTimeCode"
              autoComplete="off"
              value={passphrase}
              onChangeText={setPassphrase}
            />
          </Rows>
          <Button
            title={t("note.keyMake")}
            icon={icons.key}
            busy={busy}
            onPress={() => void generate()}
          />
        </>
      )}
      <TextButton
        color="danger"
        title={t("note.removeBlock")}
        onPress={() => {
          router.back();
          remove();
        }}
      />
    </Sheet>
  );
}
