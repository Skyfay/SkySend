import { useTranslation } from "react-i18next";
import { Txt } from "@/ui";
import { Sheet } from "@/ui/page";
import { InstanceRows, useInstances, usePublicServers } from "@/ui/servers";
import { useConnect } from "@/ui/use-connect";

/** The servers of the project, once there is more than one. */
export default function OfficialServers() {
  const { t } = useTranslation();
  useInstances();
  const official = usePublicServers("official");
  const { checking, take } = useConnect();
  return (
    <Sheet title={t("server.officials")}>
      <Txt color="muted">{t("server.officialsText")}</Txt>
      <InstanceRows list={official} checking={checking} onTake={take} />
    </Sheet>
  );
}
