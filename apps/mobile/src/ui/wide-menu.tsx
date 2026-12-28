/**
 * The menu of the system on something as wide as the place it stands in. A menu is only as wide as
 * what it holds, and the window says too little, since a sheet can be narrower. Next to something
 * else in a row it can be as high as that as well.
 */
import { MenuView } from "@expo/ui/community/menu";
import { useState, type ComponentProps, type ReactNode } from "react";
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { GUTTER } from "./theme";

export function WideMenu({
  children,
  style,
  ...menu
}: Omit<ComponentProps<typeof MenuView>, "children" | "style"> & {
  style?: StyleProp<ViewStyle>;
  children: (width: number, height: number) => ReactNode;
}) {
  const most = useWindowDimensions().width - 2 * GUTTER;
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  return (
    <View style={style} onLayout={({ nativeEvent }) => setMeasured(nativeEvent.layout)}>
      <MenuView {...menu}>{children(measured?.width ?? most, measured?.height ?? 0)}</MenuView>
    </View>
  );
}
