import { Stack, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable } from "react-native";
import { Icon, icons, styles } from "./index";
import { isIOS, useColors } from "./theme";

/** Opens the choice of the server, a button of the system on iOS. */
function ServerButton() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  return (
    <Pressable
      onPress={() => router.push("/server")}
      accessibilityRole="button"
      accessibilityLabel={t("server.title")}
      style={styles.iconButton}
    >
      <Icon name={icons.server} size={22} color={colors.text} />
    </Pressable>
  );
}

/** The stack of one tab: a large title that shrinks while scrolling, and the server button. */
export function TabStack({ title }: { title: string }) {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.page },
        headerShadowVisible: false,
        headerTintColor: colors.text,
        headerBackButtonDisplayMode: "minimal",
        ...(isIOS ? {} : { headerStyle: { backgroundColor: colors.page } }),
      }}
    >
      <Stack.Screen
        name="index"
        options={{ title, headerLargeTitleEnabled: true, headerRight: () => <ServerButton /> }}
      />
    </Stack>
  );
}
