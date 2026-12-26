import { Image, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Page, Txt } from "@/ui";
import { ServerChoice } from "@/ui/server-choice";
import icon from "../../assets/icon.png";

/** The start without a fixed server. Choosing one brings up the tabs. */
export default function Welcome() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Page>
      <View style={{ paddingTop: insets.top + 16, paddingBottom: 8, gap: 12 }}>
        <Image
          source={icon}
          accessibilityIgnoresInvertColors
          style={{ width: 64, height: 64, borderRadius: 16 }}
        />
        <Txt kind="title" heading>
          {t("server.welcome")}
        </Txt>
        <Txt color="muted">{t("server.welcomeText")}</Txt>
      </View>
      <ServerChoice onChosen={() => {}} />
    </Page>
  );
}
