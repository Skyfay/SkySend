import { NativeTabs } from "expo-router/native-tabs";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { hasAccessory, useColors } from "@/ui/theme";
import { FloatingTransferTile, TransferTile } from "@/ui/transfer-tile";

/** The tab bar of the system, Liquid Glass on iOS 26 and later. */
export default function Tabs() {
  const { t } = useTranslation();
  const colors = useColors();
  const busy = useStore(job) !== null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.groundBottom }}>
      <NativeTabs
        tintColor={colors.accentText}
        backgroundColor={colors.solid}
        indicatorColor={colors.float}
        minimizeBehavior="onScrollDown"
        // Before iOS 26 the bar had no ground at the end of a page, and the text showed through.
        disableTransparentOnScrollEdge
        // Android would show only the name of the chosen one.
        labelVisibilityMode="labeled"
      >
        <NativeTabs.Trigger name="index" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: "paperplane", selected: "paperplane.fill" }}
            md="send"
          />
          <NativeTabs.Trigger.Label>{t("tab.send")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="receive" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: "arrow.down.circle", selected: "arrow.down.circle.fill" }}
            md="download"
          />
          <NativeTabs.Trigger.Label>{t("tab.receive")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="links" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf="link" md="link" />
          <NativeTabs.Trigger.Label>{t("tab.links")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: "gearshape", selected: "gearshape.fill" }}
            md="settings"
          />
          <NativeTabs.Trigger.Label>{t("tab.settings")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        {hasAccessory && busy && (
          <NativeTabs.BottomAccessory>
            <TransferTile />
          </NativeTabs.BottomAccessory>
        )}
      </NativeTabs>
      {!hasAccessory && <FloatingTransferTile />}
    </View>
  );
}
