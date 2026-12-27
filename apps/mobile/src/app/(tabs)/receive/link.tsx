import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Field, Hint, icons, Page, styles } from "@/ui";
import { useOpenLink } from "@/ui/use-open-link";

/** The way in when the clipboard holds no link. */
export default function EnterLink() {
  const { t } = useTranslation();
  const { open, busy } = useOpenLink();
  const [link, setLink] = useState("");
  const typed = link.trim() !== "";
  const go = () => {
    if (typed) void open(link).then((done) => done && setLink(""));
  };
  return (
    <Page>
      <Stack.Screen options={{ title: t("receive.label") }} />
      <Card style={styles.padded}>
        <Field
          autoFocus
          label={t("receive.label")}
          placeholder={t("receive.placeholder")}
          keyboardType="url"
          returnKeyType="go"
          value={link}
          onChangeText={setLink}
          onSubmitEditing={go}
        />
        <Button
          title={t("receive.open")}
          icon={icons.receive}
          busy={busy}
          disabled={!typed}
          onPress={go}
        />
      </Card>
      <Hint>{t("receive.hint")}</Hint>
    </Page>
  );
}
