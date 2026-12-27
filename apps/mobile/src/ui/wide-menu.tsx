/**
 * The menu of the system on something as wide as the place it stands in. A menu is only as wide as
 * what it holds, and the window says too little, since a sheet can be narrower.
 */
import { MenuView } from "@expo/ui/community/menu";
import { useState, type ComponentProps, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { GUTTER } from "./theme";

export function WideMenu({
  children,
  ...menu
}: Omit<ComponentProps<typeof MenuView>, "children"> & {
  children: (width: number) => ReactNode;
}) {
  const most = useWindowDimensions().width - 2 * GUTTER;
  const [measured, setMeasured] = useState<number | null>(null);
  return (
    <View onLayout={({ nativeEvent }) => setMeasured(nativeEvent.layout.width)}>
      <MenuView {...menu}>{children(measured ?? most)}</MenuView>
    </View>
  );
}
