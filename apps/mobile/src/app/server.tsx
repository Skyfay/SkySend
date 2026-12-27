import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Page, Txt } from "@/ui";
import { ServerChoice } from "@/ui/server-choice";
import { Raised } from "@/ui/theme";

/** The sheet to choose another server, while the app runs. */
export default function Server() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Raised value={true}>
      <Page>
        <Txt kind="title" heading style={{ paddingTop: 20 }}>
          {t("server.title")}
        </Txt>
        <ServerChoice onChosen={() => router.back()} />
      </Page>
    </Raised>
  );
}
