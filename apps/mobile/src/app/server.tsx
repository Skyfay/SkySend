import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Sheet } from "@/ui/page";
import { ServerChoice } from "@/ui/server-choice";

/** The sheet to choose another server, while the app runs. */
export default function Server() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Sheet title={t("server.title")}>
      <ServerChoice onChosen={() => router.back()} />
    </Sheet>
  );
}
