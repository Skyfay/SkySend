import { useTranslation } from "react-i18next";
import { officialOf } from "@/lib/servers";
import { Txt } from "@/ui";
import { Sheet } from "@/ui/page";
import { InstanceRows, useInstances } from "@/ui/servers";
import { useConnect } from "@/ui/use-connect";

/** The servers of the project, once there is more than one. */
export default function OfficialServers() {
  const { t } = useTranslation();
  const list = useInstances();
  const { checking, take } = useConnect();
  return (
    <Sheet title={t("server.officials")}>
      <Txt color="muted">{t("server.officialsText")}</Txt>
      <InstanceRows list={officialOf(list)} checking={checking} onTake={take} />
    </Sheet>
  );
}
