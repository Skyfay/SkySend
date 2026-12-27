import { Stack } from "expo-router";
import { headerOptions, ServerPill } from "./headers";
import { isIOS, useColors } from "./theme";

/** The stack of one tab with its large title, and the server in use where it matters. */
export function TabStack({ title, server = false }: { title: string; server?: boolean }) {
  const colors = useColors();
  const pill = server ? () => <ServerPill /> : undefined;
  return (
    <Stack screenOptions={headerOptions(colors)}>
      <Stack.Screen
        name="index"
        options={{
          title,
          ...(isIOS
            ? { headerLargeTitleEnabled: true, headerLeft: pill }
            : { headerTitleStyle: { fontSize: 28, fontWeight: "700" }, headerRight: pill }),
        }}
      />
    </Stack>
  );
}
