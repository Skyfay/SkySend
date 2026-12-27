import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Intro } from "@/ui/intro";

/** The introduction once more, from the settings. */
export default function IntroAgain() {
  const { t } = useTranslation();
  const router = useRouter();
  return <Intro last={t("common.done")} onDone={() => router.back()} />;
}
