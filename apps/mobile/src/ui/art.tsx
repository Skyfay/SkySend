/** The drawings of the start page. They carry no text, so a screen reader skips them. */
import Svg, { Circle, G, Path, Rect } from "react-native-svg";

const hidden = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/** A small pile of photos. */
export function PhotosArt({ size, stroke }: { size: number; stroke: string }) {
  const photo = (x: number, y: number, turn: number, fill: string, opacity: number) => (
    <G transform={`rotate(${turn} ${x + 37} ${y + 48})`}>
      <Rect
        x={x}
        y={y}
        width={74}
        height={96}
        rx={12}
        fill={fill}
        fillOpacity={opacity}
        stroke={stroke}
        strokeWidth={1.6}
      />
    </G>
  );
  return (
    <Svg width={size} height={(size * 130) / 150} viewBox="0 0 150 130" fill="none" {...hidden}>
      {photo(18, 24, -14, "#ffffff", 0.35)}
      {photo(56, 22, 9, "#ffffff", 0.35)}
      {photo(38, 14, -2, "#ffffff", 1)}
      <Path
        d="m50 84 14-18 10 12 7-8 15 18"
        stroke={stroke}
        strokeWidth={3}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <Circle cx={62} cy={42} r={6} fill={stroke} />
    </Svg>
  );
}

/** Three lines of writing. */
export function LinesArt({ size, line, accent }: { size: number; line: string; accent: string }) {
  return (
    <Svg width={size} height={(size * 84) / 110} viewBox="0 0 110 84" fill="none" {...hidden}>
      <Path d="M6 10h98M6 42h74" stroke={line} strokeWidth={8} strokeLinecap="round" />
      <Path d="M6 74h44" stroke={accent} strokeWidth={8} strokeLinecap="round" />
    </Svg>
  );
}

/** How much of a link is used up, with the number in the middle drawn by the caller. */
export function Ring({ part, track, color }: { part: number; track: string; color: string }) {
  const length = 2 * Math.PI * 19;
  return (
    <Svg width={44} height={44} viewBox="0 0 44 44" fill="none" {...hidden}>
      <Circle cx={22} cy={22} r={19} stroke={track} strokeWidth={4} />
      {part > 0 && (
        <Circle
          cx={22}
          cy={22}
          r={19}
          stroke={color}
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={`${length * Math.min(part, 1)} ${length}`}
          transform="rotate(-90 22 22)"
        />
      )}
    </Svg>
  );
}
