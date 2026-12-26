import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, View } from "react-native";
import { apiFor } from "@/lib/api";
import { refreshConfig } from "@/lib/config";
import { formatBytes, hostOf } from "@/lib/format";
import { fetchPublicInstances, type PublicInstance } from "@/lib/instances";
import { serverFrom, setServer, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Field,
  Hint,
  Icon,
  icons,
  ItemRow,
  Page,
  Rows,
  SectionTitle,
  styles,
  tap,
  Txt,
} from "@/ui";
import { useColors } from "@/ui/theme";

export default function Server() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server } = useStore(settings);
  const [address, setAddress] = useState(server ? hostOf(server) : "");
  const [checking, setChecking] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [instances, setInstances] = useState<PublicInstance[] | "failed" | null>(null);

  useEffect(() => {
    fetchPublicInstances().then(setInstances, () => setInstances("failed"));
  }, []);

  const use = async (candidate: string | null) => {
    if (!candidate) {
      setProblem(t("server.invalid"));
      return;
    }
    setProblem("");
    setChecking(candidate);
    try {
      await apiFor(candidate).fetchConfig();
      setServer(candidate);
      tap();
      void refreshConfig();
      router.back();
    } catch {
      setProblem(t("server.notSkySend"));
    } finally {
      setChecking(null);
    }
  };

  return (
    <Page>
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
          onSubmitEditing={() => void use(serverFrom(address))}
        />
        <Button
          title={t("server.use")}
          busy={checking !== null}
          disabled={address.trim() === ""}
          onPress={() => void use(serverFrom(address))}
        />
      </Card>
      {problem !== "" && <Hint danger>{problem}</Hint>}
      <SectionTitle>{t("server.public")}</SectionTitle>
      {instances === null ? (
        <View style={{ padding: 24 }}>
          <ActivityIndicator />
        </View>
      ) : instances === "failed" ? (
        <Hint>{t("server.loadFailed")}</Hint>
      ) : (
        <Rows>
          {instances.map((instance) => (
            <ItemRow
              key={instance.url}
              icon={icons.server}
              title={instance.name}
              detail={[
                ...(instance.name === hostOf(instance.url) ? [] : [hostOf(instance.url)]),
                ...(instance.fileMaxSize
                  ? [t("server.upTo", { size: formatBytes(instance.fileMaxSize) })]
                  : []),
              ].join(", ")}
              onPress={() => void use(serverFrom(instance.url))}
              after={
                serverFrom(instance.url) === server ? (
                  <View style={styles.iconButton}>
                    <Icon name={icons.check} size={18} color={colors.accent} />
                  </View>
                ) : undefined
              }
            />
          ))}
        </Rows>
      )}
      <Hint>{t("server.privacy")}</Hint>
    </Page>
  );
}
