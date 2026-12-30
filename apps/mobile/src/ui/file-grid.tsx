/** Several files, all of the same size, so none looks like more than the others. */
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { styles, Txt } from "./index";
import { FolderSign, Preview } from "./preview";
import { useColors } from "./theme";

interface GridFile {
  uri: string;
  name: string;
  size: number;
  image?: boolean;
  /** In place of the size. */
  detail?: string;
  /** Stands for a whole folder. */
  isFolder?: boolean;
}

/** Up to this many files have room for large tiles. */
const FEW = 6;

export function FileGrid<T extends GridFile>({
  files,
  waiting = 0,
  columns = files.length + waiting <= FEW ? 2 : 3,
  corner,
  onPress,
  onOpen,
}: {
  files: readonly T[];
  /** So many more are on their way, each with an empty place. */
  waiting?: number;
  /** Where several grids stand on one page. */
  columns?: 2 | 3;
  /** The button in the corner of a tile. */
  corner?: (file: T) => ReactNode;
  onPress?: (file: T) => void;
  /** For the tiles of folders. */
  onOpen?: (folder: T) => void;
}) {
  const colors = useColors();
  const width = columns === 2 ? "50%" : "33.333%";
  return (
    <View style={local.grid}>
      {files.map((file) => (
        <GridTile
          key={file.uri}
          file={file}
          width={width}
          corner={corner as (file: GridFile) => ReactNode}
          onPress={(file.isFolder ? onOpen : onPress) as (file: GridFile) => void}
        />
      ))}
      {Array.from({ length: waiting }, (_, i) => (
        <View key={i} style={[local.cell, { width }]}>
          <View style={[local.picture, { backgroundColor: colors.control }]} />
        </View>
      ))}
    </View>
  );
}

/** Drawn once, since the grid follows every file that comes in. */
const GridTile = memo(function GridTile({
  file,
  width,
  corner,
  onPress,
}: {
  file: GridFile;
  width: "50%" | "33.333%";
  corner?: (file: GridFile) => ReactNode;
  onPress?: (file: GridFile) => void;
}) {
  const colors = useColors();
  const ground = { backgroundColor: colors.card };
  return (
    <View style={[local.cell, { width }]}>
      <View>
        <Pressable
          onPress={() => onPress?.(file)}
          disabled={!onPress}
          accessibilityRole={onPress ? "button" : undefined}
          accessibilityLabel={file.name}
          style={({ pressed }) => pressed && styles.pressed}
        >
          {file.isFolder ? (
            <View style={[local.picture, local.folder, ground]}>
              <FolderSign size={64} />
            </View>
          ) : (
            <Preview
              uri={file.uri}
              name={file.name}
              image={file.image}
              large
              named={false}
              style={[local.picture, ground]}
            />
          )}
        </Pressable>
        {corner && <View style={local.corner}>{corner(file)}</View>}
      </View>
      <View style={local.about}>
        <Txt kind="small" lines={1}>
          {file.name}
        </Txt>
        <Txt kind="small" color="muted" lines={1}>
          {file.detail ?? formatBytes(file.size)}
        </Txt>
      </View>
    </View>
  );
});

const local = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5, rowGap: 14 },
  cell: { paddingHorizontal: 5 },
  picture: { width: "100%", aspectRatio: 1, borderRadius: 18 },
  folder: { alignItems: "center", justifyContent: "center" },
  corner: { position: "absolute", top: 8, right: 8 },
  about: { paddingTop: 6, paddingHorizontal: 4 },
});
