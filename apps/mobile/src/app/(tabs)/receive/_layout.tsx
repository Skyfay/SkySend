import { useTranslation } from "react-i18next";
import { TabStack } from "@/ui/tab-stack";

export default function Layout() {
  const { t } = useTranslation();
  return <TabStack title={t("tab.receive")} server />;
}
