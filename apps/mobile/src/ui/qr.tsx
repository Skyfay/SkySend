import QRCode from "qrcode";
import { useMemo } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

/** A QR code drawn on this device, dark on white in both schemes so every camera reads it. */
export function Qr({ text, size, label }: { text: string; size: number; label: string }) {
  const { path, count } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
    let path = "";
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) {
        if (modules.get(row, col)) path += `M${col} ${row}h1v1h-1z`;
      }
    }
    return { path, count: modules.size };
  }, [text]);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{
        backgroundColor: "#ffffff",
        padding: 18,
        borderRadius: 28,
        borderCurve: "continuous",
      }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${count} ${count}`}>
        <Path d={path} fill="#0b0d17" />
      </Svg>
    </View>
  );
}
