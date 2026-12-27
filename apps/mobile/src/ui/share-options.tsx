import { MenuView } from "@expo/ui/community/menu";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";
import { meetsPasswordMinimum, MIN_PASSWORD_LENGTH } from "@skysend/crypto";
import type { ServerConfig } from "@skysend/transfer";
import { formatSpanAfter } from "@/lib/format";
import { offeredBy, startingOptions, type Offered, type ShareKind } from "@/lib/defaults";
import { defaultsOf, settings } from "@/lib/settings";
import type { ShareOptions } from "@/lib/transfer";
import {
  Hint,
  Icon,
  icons,
  PasswordField,
  Row,
  Rows,
  SwitchRow,
  tap,
  type IconName,
} from "./index";
import { GUTTER, useColors } from "./theme";

/** A row that opens the menu of the system with its choices. */
export function ChoiceRow<T extends string | number>({
  label,
  value,
  choices,
  icon,
  onChange,
}: {
  icon?: IconName;
  label: string;
  value: T;
  /** `short` is what the row shows where the menu has more to say. */
  choices: ReadonlyArray<{ value: T; label: string; short?: string }>;
  onChange: (value: T) => void;
}) {
  const colors = useColors();
  // The menu is as wide as what it holds, so the row says how wide it is.
  const width = useWindowDimensions().width - 2 * GUTTER;
  const chosen = choices.find((choice) => choice.value === value);
  return (
    <MenuView
      actions={choices.map((choice) => ({
        id: String(choice.value),
        title: choice.label,
        state: choice.value === value ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        tap();
        const picked = choices.find((choice) => String(choice.value) === nativeEvent.event);
        if (picked) onChange(picked.value);
      }}
    >
      <Row
        width={width}
        icon={icon}
        label={label}
        value={chosen?.short ?? chosen?.label ?? ""}
        after={<Icon name={icons.choose} size={15} color={colors.muted} />}
      />
    </MenuView>
  );
}

export interface OptionValues {
  expireSec: number;
  limit: number;
  usePassword: boolean;
  password: string;
}

/** The options of a share. They start with the wish of the person, or what the server suggests. */
export function useOptions(server: string, config: ServerConfig, kind: ShareKind) {
  const offered = offeredBy(config, kind);
  const [values, setValues] = useState<OptionValues>(() => ({
    ...startingOptions(defaultsOf(settings.get(), server)[kind], offered),
    password: "",
  }));
  const withPassword = offered.forcePassword || values.usePassword;
  const password = withPassword ? values.password : "";
  const options: ShareOptions = { expireSec: values.expireSec, limit: values.limit, password };
  return {
    offered,
    values,
    change: (change: Partial<OptionValues>) => setValues((old) => ({ ...old, ...change })),
    options,
    ready: !withPassword || meetsPasswordMinimum(password),
  };
}

/** How the limit of a link is called, and its sign. */
export const LIMITS = {
  file: { label: "send.downloads", icon: icons.receive },
  note: { label: "send.views", icon: icons.eye },
} as const;

/** The choices of a server for one kind of link, in words. */
export function useChoices() {
  const { t } = useTranslation();
  return {
    expires: ({ expireOptions }: Offered) =>
      expireOptions.map((value) => ({
        value,
        label: t("send.after", { time: formatSpanAfter(value) }),
      })),
    limits: ({ limitOptions }: Offered) =>
      limitOptions.map((value) => ({
        value,
        label: value === 0 ? t("send.unlimited") : value.toLocaleString(),
      })),
  };
}

export function ShareOptionRows({
  kind,
  values,
  offered,
  onChange,
}: {
  kind: ShareKind;
  values: OptionValues;
  offered: Offered;
  onChange: (change: Partial<OptionValues>) => void;
}) {
  const { t } = useTranslation();
  const choices = useChoices();
  const withPassword = offered.forcePassword || values.usePassword;
  return (
    <>
      <Rows>
        <ChoiceRow
          key="expires"
          icon={icons.clock}
          label={t("send.expires")}
          value={values.expireSec}
          choices={choices.expires(offered)}
          onChange={(expireSec) => onChange({ expireSec })}
        />
        <ChoiceRow
          key="limit"
          icon={LIMITS[kind].icon}
          label={t(LIMITS[kind].label)}
          value={values.limit}
          choices={choices.limits(offered)}
          onChange={(limit) => onChange({ limit })}
        />
        <SwitchRow
          key="password"
          icon={icons.lock}
          label={t("common.password")}
          value={withPassword}
          disabled={offered.forcePassword}
          onChange={(usePassword) => onChange({ usePassword })}
        />
        {withPassword && (
          <View key="field" style={{ padding: 10, paddingRight: 2 }}>
            <PasswordField
              value={values.password}
              onChangeText={(password) => onChange({ password })}
            />
          </View>
        )}
      </Rows>
      {withPassword && (
        <Hint>
          {offered.forcePassword ? `${t("settings.forced")} ` : ""}
          {t("send.passwordHint", { count: MIN_PASSWORD_LENGTH })}
        </Hint>
      )}
    </>
  );
}
