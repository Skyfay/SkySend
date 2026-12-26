import type { ExpoConfig } from "expo/config";

/**
 * The prototype has an identifier of its own. A bundle ID that a free Apple account registers
 * stays with that account, so the final one is kept for the store.
 */
const ID = "app.skysend.prototype";

/** Lets an Android build talk to a dev server without TLS. Never set it for a real build. */
const devHttp = process.env.SKYSEND_DEV_HTTP === "1";

/** The languages of the web app, `src/i18n` holds their texts. */
const LANGUAGES = [
  "en",
  "de",
  "es",
  "fr",
  "fi",
  "sv",
  "nb",
  "nl",
  "it",
  "pl",
  "pt-BR",
  "zh-Hans",
  "zh-Hant",
  "ja",
  "ru",
  "uk",
];

const config: ExpoConfig = {
  name: "SkySend",
  slug: "skysend",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  scheme: "skysend",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: ID,
    supportsTablet: true,
    infoPlist: {
      // Standard algorithms only, declared so an upload to TestFlight asks nothing.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: ID,
    adaptiveIcon: { foregroundImage: "./assets/icon-foreground.png", backgroundColor: "#eef0f6" },
    softwareKeyboardLayoutMode: "resize",
    // The links and their keys never go into a cloud backup.
    allowBackup: false,
  },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        image: "./assets/icon-foreground.png",
        imageWidth: 200,
        backgroundColor: "#eef0f6",
        dark: { image: "./assets/icon-foreground.png", backgroundColor: "#06070c" },
      },
    ],
    ["expo-secure-store", { faceIDPermission: false }],
    // Lists the languages in the settings of the system, where each app can have its own.
    ["expo-localization", { supportedLocales: { ios: LANGUAGES, android: LANGUAGES } }],
    // The photo picker of the system needs no permission, and nothing takes pictures.
    [
      "expo-image-picker",
      { photosPermission: false, cameraPermission: false, microphonePermission: false },
    ],
    "react-native-quick-crypto",
    ...(devHttp
      ? [["expo-build-properties", { android: { usesCleartextTraffic: true } }] as [string, object]]
      : []),
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
