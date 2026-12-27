import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isOver, links, removeLink } from "@/lib/links";
import { problemText } from "@/lib/problems";
import { useStore } from "@/lib/store";
import { deleteShare } from "@/lib/transfer";
import { Button, icons, Txt } from "@/ui";
import { LinkDetails, useLinkName } from "@/ui/link-details";

/** A link of the list, or a note that was just sent. */
export default function LinkSheet() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const nameOf = useLinkName();
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const link = useStore(links).find((known) => known.id === id);
  const [busy, setBusy] = useState(false);
  // The clock of the moment the sheet opened, so a render stays pure.
  const [openedAt] = useState(() => Date.now());
  if (!link) return null;
  const expired = isOver(link, openedAt);

  const remove = async () => {
    setBusy(true);
    try {
      if (!expired) await deleteShare(link);
      router.back();
      await removeLink(link.id);
    } catch (err) {
      setBusy(false);
      Alert.alert(t("transfer.failed"), problemText(err));
    }
  };
  const ask = () =>
    Alert.alert(t("link.deleteTitle"), t("link.deleteText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void remove() },
    ]);

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        padding: 20,
        paddingTop: 28,
        paddingBottom: insets.bottom + 24,
        gap: 16,
      }}
    >
      <Txt kind="title" heading lines={2}>
        {fresh ? t("link.ready") : nameOf(link)}
      </Txt>
      <LinkDetails link={link} />
      {!fresh && (
        <Button
          kind="danger"
          title={t(expired ? "link.forget" : "link.delete")}
          icon={icons.trash}
          busy={busy}
          onPress={expired ? () => void remove() : ask}
        />
      )}
      <Button kind="plain" title={t("common.close")} onPress={() => router.back()} />
    </ScrollView>
  );
}
