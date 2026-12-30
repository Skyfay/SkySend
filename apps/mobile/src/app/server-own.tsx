import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, StyleSheet, View } from "react-native";
import { INSTALL_URL } from "@/lib/report";
import { Button, Card, Field, icons, Row, Rows, SectionTitle, Sign, styles, Txt } from "@/ui";
import { Sheet } from "@/ui/page";
import { useConnect } from "@/ui/use-connect";

/** The button below the address, which the keyboard must not hide. */
const ADDRESS_BUTTON = 72;

/** The address of a server that is on no list, and how to get one. */
export default function OwnServer() {
  const { t } = useTranslation();
  const [address, setAddress] = useState("");
  const { checking, takeTyped } = useConnect();
  return (
    <Sheet title={t("server.own")} below={ADDRESS_BUTTON}>
      <Card style={styles.padded}>
        <Txt kind="headline">{t("server.address")}</Txt>
        <Field
          label={t("server.address")}
          placeholder="send.example.com"
          keyboardType="url"
          textContentType="URL"
          returnKeyType="go"
          value={address}
          onChangeText={setAddress}
          onSubmitEditing={() => takeTyped(address)}
        />
        <Button
          title={t("server.use")}
          busy={checking !== null}
          disabled={address.trim() === ""}
          onPress={() => takeTyped(address)}
        />
      </Card>
      <SectionTitle>{t("server.none")}</SectionTitle>
      <Rows>
        <View key="about" style={local.about}>
          <Sign icon={icons.server} />
          <Txt kind="label" color="muted" style={styles.grow}>
            {t("server.noneText")}
          </Txt>
        </View>
        <Row
          key="guide"
          icon={icons.guide}
          color="accentText"
          label={t("server.guide")}
          onPress={() => void Linking.openURL(INSTALL_URL)}
        />
      </Rows>
    </Sheet>
  );
}

const local = StyleSheet.create({
  about: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
});
