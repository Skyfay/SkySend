import { MenuView } from "@expo/ui/community/menu";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";
import { meetsPasswordMinimum, MIN_PASSWORD_LENGTH } from "@skysend/crypto";
import { formatSpanAfter } from "@/lib/format";
import { startingOptions, type Offered } from "@/lib/defaults";
import { settings } from "@/lib/settings";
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
  choices: ReadonlyArray<{ value: T; label: string }>;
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
        value={chosen?.label ?? ""}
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
export function useOptions(offered: Offered, forcePassword: boolean) {
  const [values, setValues] = useState<OptionValues>(() => ({
    ...startingOptions(settings.get().defaults, offered),
    password: "",
  }));
  const password = forcePassword || values.usePassword ? values.password : "";
  const ready = forcePassword || values.usePassword ? meetsPasswordMinimum(password) : true;
  const options: ShareOptions = { expireSec: values.expireSec, limit: values.limit, password };
  return {
    values,
    change: (change: Partial<OptionValues>) => setValues((old) => ({ ...old, ...change })),
    options,
    ready,
  };
}

export function ShareOptionRows({
  values,
  expireOptions,
  limitOptions,
  limitLabel,
  limitIcon,
  forcePassword,
  onChange,
}: {
  values: OptionValues;
  expireOptions: readonly number[];
  limitOptions: readonly number[];
  limitLabel: string;
  limitIcon: IconName;
  forcePassword: boolean;
  onChange: (change: Partial<OptionValues>) => void;
}) {
  const { t } = useTranslation();
  const withPassword = forcePassword || values.usePassword;
  return (
    <>
      <Rows>
        <ChoiceRow
          key="expires"
          icon={icons.clock}
          label={t("send.expires")}
          value={values.expireSec}
          choices={expireOptions.map((value) => ({
            value,
            label: t("send.after", { time: formatSpanAfter(value) }),
          }))}
          onChange={(expireSec) => onChange({ expireSec })}
        />
        <ChoiceRow
          key="limit"
          icon={limitIcon}
          label={limitLabel}
          value={values.limit}
          choices={limitOptions.map((value) => ({
            value,
            label: value === 0 ? t("send.unlimited") : value.toLocaleString(),
          }))}
          onChange={(limit) => onChange({ limit })}
        />
        <SwitchRow
          key="password"
          icon={icons.lock}
          label={t("common.password")}
          value={withPassword}
          disabled={forcePassword}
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
      {withPassword && <Hint>{t("send.passwordHint", { count: MIN_PASSWORD_LENGTH })}</Hint>}
    </>
  );
}
