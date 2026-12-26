import { MenuView } from "@expo/ui/community/menu";
import { useTranslation } from "react-i18next";
import { Switch, useWindowDimensions, View } from "react-native";
import { MIN_PASSWORD_LENGTH } from "@skysend/crypto";
import { formatSpanAfter } from "@/lib/format";
import { Hint, Icon, icons, PasswordField, Row, Rows, tap } from "./index";
import { GUTTER, useColors } from "./theme";

/** A row that opens the menu of the system with its choices. */
function ChoiceRow({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: number;
  choices: ReadonlyArray<{ value: number; label: string }>;
  onChange: (value: number) => void;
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
        onChange(Number(nativeEvent.event));
      }}
    >
      <Row
        width={width}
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

export function ShareOptionRows({
  values,
  expireOptions,
  limitOptions,
  limitLabel,
  forcePassword,
  onChange,
}: {
  values: OptionValues;
  expireOptions: readonly number[];
  limitOptions: readonly number[];
  limitLabel: string;
  forcePassword: boolean;
  onChange: (change: Partial<OptionValues>) => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const withPassword = forcePassword || values.usePassword;
  return (
    <>
      <Rows>
        <ChoiceRow
          key="expires"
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
          label={limitLabel}
          value={values.limit}
          choices={limitOptions.map((value) => ({
            value,
            label: value === 0 ? t("send.unlimited") : value.toLocaleString(),
          }))}
          onChange={(limit) => onChange({ limit })}
        />
        <Row
          key="password"
          label={t("common.password")}
          after={
            <Switch
              accessibilityLabel={t("common.password")}
              value={withPassword}
              disabled={forcePassword}
              onValueChange={(usePassword) => onChange({ usePassword })}
              trackColor={{ true: colors.accent }}
            />
          }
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
