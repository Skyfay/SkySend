/** What a file looks like: the picture, a frame of the video, or a sheet of paper with its kind. */
import { useEffect, useState, type ReactNode } from "react";
import {
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { isAlbum, isImage, isVideo, kindOf } from "@/lib/names";
import { groundAt } from "@/lib/palette";
import { videoFrame } from "@/lib/preview";
import { Icon, icons, Txt } from "./index";
import { useColors } from "./theme";

/** The picture of a file, null while it is made or when there is none. */
function usePicture(uri: string | undefined, name: string, image: boolean): string | null {
  const video = isVideo(name) && !image;
  const [frame, setFrame] = useState<{ uri: string; picture: string | null } | null>(null);
  useEffect(() => {
    if (!video || !uri) return;
    let live = true;
    void videoFrame(uri).then((picture) => live && setFrame({ uri, picture }));
    return () => {
      live = false;
    };
  }, [uri, video]);
  if (!uri) return null;
  if (video) return frame?.uri === uri ? frame.picture : null;
  return image || isImage(name) ? uri : null;
}

/** Fills the place it is given. `large` also names a file that has no picture. */
export function Preview({
  uri,
  name,
  image = false,
  large = false,
  named = large,
  many = false,
  style,
  children,
}: {
  /** Left out for a file that is not on this device. */
  uri?: string;
  name: string;
  /** Known to be a picture, whatever its name says. */
  image?: boolean;
  large?: boolean;
  /** False where the name stands next to it already. */
  named?: boolean;
  /** Stands for several files, this one is the first of them. */
  many?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const colors = useColors();
  const picture = usePicture(uri, name, image);
  const video = isVideo(name);
  return (
    <View style={[local.preview, { backgroundColor: colors.control }, style]}>
      {/* Stays visible below a picture this device cannot read. */}
      {many ? (
        <Papers size={large ? 64 : 30} />
      ) : (
        <Paper kind={kindOf(name)} size={large ? 64 : 30} />
      )}
      {named && !many && picture === null && !video && (
        <Txt kind="small" lines={2} style={local.name}>
          {name}
        </Txt>
      )}
      {picture !== null && (
        <Image
          source={{ uri: picture }}
          resizeMode="cover"
          // Reads a small version of a large photo.
          resizeMethod="resize"
          fadeDuration={0}
          style={StyleSheet.absoluteFill}
        />
      )}
      {/* Only on a picture, on the sheet of paper it would hide the kind of the file. */}
      {video && !many && picture !== null && (
        <View style={[local.play, large && local.playLarge]}>
          <Icon name={icons.play} size={large ? 22 : 11} color="#ffffff" />
        </View>
      )}
      {many && !large && picture !== null && (
        <View style={local.badge}>
          <Icon name={icons.several} size={11} color="#ffffff" />
        </View>
      )}
      {children}
    </View>
  );
}

/** The preview of an entry in a list. */
export const SmallPreview = (file: {
  uri?: string;
  name: string;
  image?: boolean;
  many?: boolean;
}) => <Preview {...file} style={local.small} />;

/** One small preview for all files that belong together. */
export function FilesPreview({
  files,
  picture,
}: {
  files: ReadonlyArray<{ uri?: string; name: string; image?: boolean }>;
  /** The picture that was made of them, for files that are not on this device. */
  picture?: string;
}) {
  const first = files[0];
  if (!first) return null;
  const many = files.length > 1;
  const hidden = many && !isAlbum(files.map(({ name }) => name));
  const shown = picture ? { ...first, uri: picture, image: true } : first;
  return <SmallPreview {...shown} uri={hidden ? undefined : shown.uri} many={many} />;
}

/** A sheet of paper that says what kind of file it is. */
function Paper({ kind, size }: { kind: string; size: number }) {
  const colors = useColors();
  return (
    <View style={local.paper}>
      <Svg width={size} height={size * 1.25} viewBox="0 0 24 30">
        <Path
          d="M4 0h11l9 9v17a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z"
          fill={colors.muted}
          fillOpacity={0.35}
        />
        <Path d="M15 0l9 9h-6a3 3 0 0 1-3-3z" fill={colors.muted} fillOpacity={0.6} />
      </Svg>
      {kind !== "" && (
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            local.kind,
            {
              color: colors.text,
              bottom: size * 0.18,
              fontSize: size * (kind.length > 4 ? 0.24 : 0.3),
            },
          ]}
        >
          {kind}
        </Text>
      )}
    </View>
  );
}

/** A folder that was chosen as a whole. */
export function FolderSign({ size }: { size: number }) {
  const { accent } = useColors();
  return (
    <Svg width={size} height={size * 0.8} viewBox="0 0 40 32">
      <Path
        d="M4 0h10.5a4 4 0 0 1 2.9 1.2L20 4h16a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z"
        fill={accent}
        fillOpacity={0.55}
      />
      <Path d="M0 12h40v16a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z" fill={accent} />
    </Svg>
  );
}

/** Several files as a stack of sheets, called ZIP, since that is what they travel as. */
function Papers({ size }: { size: number }) {
  const colors = useColors();
  const behind = (offset: number, opacity: number) => (
    <View
      style={{
        position: "absolute",
        top: -offset,
        left: offset,
        width: size,
        height: size * 1.25,
        borderRadius: size / 6,
        backgroundColor: colors.muted,
        opacity,
      }}
    />
  );
  return (
    <View style={{ transform: [{ translateX: -size * 0.1 }, { translateY: size * 0.1 }] }}>
      {behind(size * 0.2, 0.2)}
      {behind(size * 0.1, 0.3)}
      {/* Hides the sheets behind the first one, which is see-through. */}
      <View style={{ backgroundColor: colors.float, borderRadius: size / 6 }}>
        <Paper kind="ZIP" size={size} />
      </View>
    </View>
  );
}

/** Up to four files at once, the first one large. */
export function Mosaic({
  files,
  height,
}: {
  files: ReadonlyArray<{ uri: string; name: string }>;
  height: number;
}) {
  const [first, ...others] = files;
  if (!first) return null;
  const side = others.slice(0, 2);
  const more = files.length - 1 - side.length;
  return (
    <View style={[local.mosaic, { height }]}>
      <Preview {...first} large style={local.first} />
      {side.length > 0 && (
        <View style={local.side}>
          {side.map((file, i) => (
            <Preview key={file.uri} {...file} style={local.one}>
              {more > 0 && i === side.length - 1 && (
                <View style={[StyleSheet.absoluteFill, local.more]}>
                  <Txt kind="section" style={local.white}>{`+${more}`}</Txt>
                </View>
              )}
            </Preview>
          ))}
        </View>
      )}
    </View>
  );
}

/** Makes a picture run into the page below it, so text on it reads well. */
export function Fade({ color, from, to = 1 }: { color: string; from: number; to?: number }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset={from} stopColor={color} stopOpacity={0} />
            <Stop offset={to} stopColor={color} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width={100} height={100} fill="url(#fade)" />
      </Svg>
    </View>
  );
}

/** How high the picture at the top of a sheet is. */
const PICTURE = 250;

/** The top of a sheet about something: its picture or sign, its name and one line about it. */
export function Hero({
  picture,
  title,
  detail,
}: {
  /** A picture fills the top, anything else stands in the middle of it. */
  picture: ReactNode;
  title: string;
  detail: string;
}) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  return (
    <View style={local.hero}>
      {/* The words stand below the picture, never on it, since a screenshot has words itself. */}
      <View style={local.heroPicture}>
        {picture}
        <Fade color={groundAt(colors, PICTURE / height)} from={0.7} />
      </View>
      <Txt kind="title" heading lines={2} style={local.center}>
        {title}
      </Txt>
      <Txt kind="label" color="muted" style={local.center}>
        {detail}
      </Txt>
    </View>
  );
}

/** The sign of something without a picture, large enough for a hero. */
export function HeroSign({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <View style={[local.heroSign, { backgroundColor: colors.control }]}>{children}</View>;
}

const local = StyleSheet.create({
  preview: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderCurve: "continuous",
  },
  small: { width: 52, height: 52 },
  paper: { alignItems: "center" },
  kind: { position: "absolute", fontWeight: "800" },
  name: { marginTop: 10, paddingHorizontal: 10, textAlign: "center" },
  play: {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  playLarge: { width: 52, height: 52, borderRadius: 26 },
  mosaic: { flexDirection: "row", gap: 8 },
  first: { flex: 2 },
  side: { flex: 1, gap: 8 },
  one: { flex: 1 },
  more: { backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  white: { color: "#ffffff" },
  hero: { gap: 4 },
  heroPicture: {
    height: PICTURE,
    marginBottom: 8,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  heroSign: {
    width: 112,
    height: 112,
    borderRadius: 32,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center", paddingHorizontal: 24 },
});
