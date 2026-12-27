import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { opened } from "@/lib/opened";
import { noted, problemText } from "@/lib/problems";
import { findShare } from "@/lib/transfer";

/** Looks a link up and shows what it holds. True when it worked. */
export function useOpenLink() {
  const { t } = useTranslation();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const open = async (url: string): Promise<boolean> => {
    setBusy(true);
    try {
      opened.set(await noted("find-link", () => findShare(url)));
      router.push("/open");
      return true;
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { open, busy };
}
