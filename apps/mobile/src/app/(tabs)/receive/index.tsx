import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { parseShareLink } from "@skysend/transfer";
import { opened } from "@/lib/opened";
import { problemText } from "@/lib/problems";
import { findShare } from "@/lib/transfer";
import { Button, Card, Field, Hint, icons, Page, styles, Txt } from "@/ui";

function isShareLink(text: string): boolean {
  try {
    parseShareLink(text.trim(), ["file", "note"]);
    return true;
  } catch {
    return false;
  }
}

export default function Receive() {
  const { t } = useTranslation();
  const router = useRouter();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const open = async (url: string) => {
    setProblem("");
    setBusy(true);
    try {
      opened.set(await findShare(url));
      router.push("/receive/open");
      setLink("");
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (!isShareLink(text)) {
      setProblem(t("receive.noClipboard"));
      return;
    }
    setLink(text.trim());
    await open(text);
  };

  const typed = link.trim() !== "";
  return (
    <Page>
      <Card style={styles.padded}>
        <Txt kind="headline">{t("receive.label")}</Txt>
        <Field
          label={t("receive.label")}
          placeholder={t("receive.placeholder")}
          keyboardType="url"
          returnKeyType="go"
          value={link}
          onChangeText={setLink}
          onSubmitEditing={() => typed && void open(link)}
        />
        <Button
          title={t(typed ? "receive.open" : "receive.paste")}
          icon={typed ? icons.receive : icons.paste}
          busy={busy}
          onPress={() => void (typed ? open(link) : paste())}
        />
      </Card>
      {problem !== "" && <Hint danger>{problem}</Hint>}
      <Hint>{t("receive.hint")}</Hint>
    </Page>
  );
}
