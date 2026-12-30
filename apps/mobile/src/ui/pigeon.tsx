import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from "react-native-svg";

/** The logo, the same drawing as the icon of the app. It keeps its colors on every server. */
export function Pigeon({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 532 532">
      <Defs>
        <ClipPath id="pigeon-body">
          <Path d="M444 226C446 372 356 456 236 456C156 456 92 420 40 344C164 356 300 336 308 226A68 68 0 0 1 444 226Z" />
        </ClipPath>
        <ClipPath id="pigeon-head">
          <Rect x={376} y={150} width={80} height={118} />
        </ClipPath>
      </Defs>
      <G transform="translate(-28 1)">
        <Path d="M300 300C348 232 340 136 292 74C238 118 214 196 236 290Z" fill="#067a57" />
        <G clipPath="url(#pigeon-body)">
          <Rect width={512} height={512} fill="#07996c" />
          <Circle cx={250} cy={190} r={214} fill="#12b583" />
        </G>
        <Path d="M322 352C226 376 120 300 96 128C224 144 338 230 322 352Z" fill="#4dcba3" />
        <Path
          d="M322 352C262 366 196 342 152 284C218 316 280 316 317 304C323 320 324 336 322 352Z"
          fill="#067a57"
        />
        <G transform="translate(39 -9)">
          <G transform="rotate(6 452 240) translate(452 308) scale(0.96)">
            <Path
              d="M-34 0V-34A34 34 0 0 1 34 -34V0"
              fill="none"
              stroke="#067a57"
              strokeWidth={20}
            />
            <Rect x={-62} y={-8} width={124} height={100} rx={22} fill="#fff0df" />
            <Path
              d="M22 -8H40A22 22 0 0 1 62 14V70A22 22 0 0 1 40 92H-10Q26 52 22 -8Z"
              fill="#eabb87"
            />
            <Path
              transform="translate(0 40) scale(0.9)"
              d="M0 -30A20 20 0 0 1 11 7L17 34H-17L-11 7A20 20 0 0 1 0 -30Z"
              fill="#067a57"
            />
          </G>
        </G>
        <Path
          d="M410 234C436 239 456 241 474 239Q486 239 481 247C470 262 444 267 410 266Z"
          fill="#c97a31"
        />
        <Path
          d="M410 184C446 184 476 196 499 213Q507 220 498 225Q492 227 484 226C458 223 436 225 410 232Z"
          fill="#e39a4f"
        />
        <Path
          clipPath="url(#pigeon-head)"
          d="M376 158A68 68 0 0 1 444 226Q444.6 262 438 292H376Z"
          fill="#12b583"
        />
        <Circle cx={388} cy={212} r={14} fill="#0b2a20" />
      </G>
    </Svg>
  );
}
