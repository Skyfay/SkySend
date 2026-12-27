import { useTranslation } from "react-i18next";
import { markIntroSeen, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Txt } from "@/ui";
import { Intro } from "@/ui/intro";
import { TabPage } from "@/ui/page";
import { ADDRESS_BUTTON, ServerChoice } from "@/ui/server-choice";

/** The start without a fixed server. Choosing one brings up the tabs. */
export default function Welcome() {
  const { t } = useTranslation();
  const { introSeen } = useStore(settings);
  if (!introSeen) return <Intro last={t("send.chooseServer")} onDone={markIntroSeen} />;
  return (
    <TabPage title={t("server.welcome")} below={ADDRESS_BUTTON}>
      <Txt color="muted" style={{ marginTop: -8 }}>
        {t("server.welcomeText")}
      </Txt>
      <ServerChoice onChosen={() => {}} />
    </TabPage>
  );
}
