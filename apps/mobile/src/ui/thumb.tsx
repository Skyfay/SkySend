import type { ReactNode } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Icon, icons } from "./index";
import { useColors } from "./theme";

/** A square preview: the picture itself, or a sign for a video. */
export function Thumb({
  uri,
  image,
  children,
}: {
  uri: string;
  image: boolean;
  children?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={[local.thumb, { backgroundColor: colors.card }]}>
      {/* Stays visible below a picture this device cannot read. */}
      <Icon name={image ? icons.photo : icons.video} size={26} color={colors.muted} />
      {image && (
        <Image
          source={{ uri }}
          resizeMode="cover"
          // Reads a small version of a large photo.
          resizeMethod="resize"
          fadeDuration={0}
          style={StyleSheet.absoluteFill}
        />
      )}
      {children}
    </View>
  );
}

/** Three squares side by side. */
export const grid = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", margin: -3 },
  cell: { width: "33.333%", aspectRatio: 1, padding: 3 },
});

const local = StyleSheet.create({
  thumb: {
    flex: 1,
    borderRadius: 18,
    borderCurve: "continuous",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
});
