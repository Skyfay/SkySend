import { NativeTabs } from "expo-router/native-tabs";
import { useTranslation } from "react-i18next";
import { useColors } from "@/ui/theme";

/** The tab bar of the system, Liquid Glass on iOS 26 and later. */
export default function Tabs() {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <NativeTabs
      tintColor={colors.accentText}
      backgroundColor={colors.card}
      indicatorColor={colors.soft}
      minimizeBehavior="onScrollDown"
    >
      <NativeTabs.Trigger name="(send)">
        <NativeTabs.Trigger.Icon
          sf={{ default: "paperplane", selected: "paperplane.fill" }}
          md="send"
        />
        <NativeTabs.Trigger.Label>{t("tab.send")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="receive">
        <NativeTabs.Trigger.Icon
          sf={{ default: "arrow.down.circle", selected: "arrow.down.circle.fill" }}
          md="download"
        />
        <NativeTabs.Trigger.Label>{t("tab.receive")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="links">
        <NativeTabs.Trigger.Icon sf="link" md="link" />
        <NativeTabs.Trigger.Label>{t("tab.links")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
