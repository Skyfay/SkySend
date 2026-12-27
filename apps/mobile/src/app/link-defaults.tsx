import { useTranslation } from "react-i18next";
import { useServer } from "@/lib/config";
import { offeredBy, type ShareKind } from "@/lib/defaults";
import { hostOf } from "@/lib/format";
import { defaultsOf, setDefaults, settings, type LinkDefaults } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Hint, icons, Rows, SectionTitle, SwitchRow } from "@/ui";
import { Sheet } from "@/ui/page";
import { ChoiceRow, LIMITS, useChoices } from "@/ui/share-options";

/** Takes what the server suggests. Zero is a limit already, the one without an end. */
const SERVER = -1;

/** What new links on the server in use start with. */
export default function LinkDefaultsSheet() {
  const { t } = useTranslation();
  const { server, config } = useServer();
  const choices = useChoices();
  const saved = useStore(settings);
  if (!server || !config) return null;
  const defaults = defaultsOf(saved, server);
  const own = { value: SERVER, label: t("settings.byServer"), short: t("settings.fromServer") };
  const wish = (value: number) => (value === SERVER ? null : value);
  const kinds: ShareKind[] = config.enabledServices.filter(
    (service): service is ShareKind => service === "file" || service === "note",
  );
  const forced = kinds.some((kind) => offeredBy(config, kind).forcePassword);
  return (
    <Sheet title={t("settings.newLinks")}>
      <Hint>{t("settings.forServer", { host: hostOf(server) })}</Hint>
      {kinds.map((kind) => {
        const offered = offeredBy(config, kind);
        const change = (part: Partial<LinkDefaults>) =>
          setDefaults(server, { ...defaults, [kind]: { ...defaults[kind], ...part } });
        return [
          <SectionTitle key={`${kind}-title`}>
            {t(kind === "file" ? "send.files" : "settings.notes")}
          </SectionTitle>,
          <Rows key={kind}>
            <ChoiceRow
              key="expires"
              icon={icons.clock}
              label={t("send.expires")}
              value={defaults[kind].expireSec ?? SERVER}
              choices={[own, ...choices.expires(offered)]}
              onChange={(value) => change({ expireSec: wish(value) })}
            />
            <ChoiceRow
              key="limit"
              icon={LIMITS[kind].icon}
              label={t(LIMITS[kind].label)}
              value={defaults[kind].limit ?? SERVER}
              choices={[own, ...choices.limits(offered)]}
              onChange={(value) => change({ limit: wish(value) })}
            />
            <SwitchRow
              key="password"
              icon={icons.lock}
              label={t("settings.withPassword")}
              value={offered.forcePassword || defaults[kind].password}
              disabled={offered.forcePassword}
              onChange={(password) => change({ password })}
            />
          </Rows>,
        ];
      })}
      {forced && <Hint>{t("settings.forced")}</Hint>}
      <Hint>{t("settings.newLinksHint")}</Hint>
    </Sheet>
  );
}
