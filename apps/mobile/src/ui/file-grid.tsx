/** Several files, all of the same size, so none looks like more than the others. */
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { styles, Txt } from "./index";
import { Preview } from "./preview";
import { useColors } from "./theme";

interface GridFile {
  uri: string;
  name: string;
  size: number;
  image?: boolean;
}

/** Up to this many files have room for large tiles. */
const FEW = 6;

export function FileGrid<T extends GridFile>({
  files,
  corner,
  onPress,
}: {
  files: readonly T[];
  /** The button in the corner of a tile. */
  corner: (file: T) => ReactNode;
  onPress?: (file: T) => void;
}) {
  const colors = useColors();
  const width = files.length <= FEW ? "50%" : "33.333%";
  return (
    <View style={local.grid}>
      {files.map((file) => (
        <View key={file.uri} style={[local.cell, { width }]}>
          <View>
            <Pressable
              onPress={() => onPress?.(file)}
              disabled={!onPress}
              accessibilityRole={onPress ? "button" : undefined}
              accessibilityLabel={file.name}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Preview
                uri={file.uri}
                name={file.name}
                image={file.image}
                large
                named={false}
                style={[local.picture, { backgroundColor: colors.card }]}
              />
            </Pressable>
            <View style={local.corner}>{corner(file)}</View>
          </View>
          <View style={local.about}>
            <Txt kind="small" lines={1}>
              {file.name}
            </Txt>
            <Txt kind="small" color="muted" lines={1}>
              {formatBytes(file.size)}
            </Txt>
          </View>
        </View>
      ))}
    </View>
  );
}

const local = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5, rowGap: 14 },
  cell: { paddingHorizontal: 5 },
  picture: { width: "100%", aspectRatio: 1, borderRadius: 18 },
  corner: { position: "absolute", top: 8, right: 8 },
  about: { paddingTop: 6, paddingHorizontal: 4 },
});
