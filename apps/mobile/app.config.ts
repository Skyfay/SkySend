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

/** Why the app wants to add to the photo library. iOS shows it when it asks. */
const SAVE_PHOTOS: Record<string, string> = {
  en: "SkySend adds a photo or video only when you choose Save to Photos.",
  de: "SkySend fügt ein Foto oder Video nur hinzu, wenn du «In Fotos sichern» wählst.",
  es: "SkySend solo añade una foto o un vídeo cuando eliges Guardar en Fotos.",
  fr: "SkySend n'ajoute une photo ou une vidéo que si vous choisissez Enregistrer dans Photos.",
  fi: "SkySend lisää kuvan tai videon vain, kun valitset Tallenna Kuviin.",
  sv: "SkySend lägger bara till en bild eller video när du väljer Spara i Bilder.",
  nb: "SkySend legger bare til et bilde eller en video når du velger Arkiver i Bilder.",
  nl: "SkySend voegt alleen een foto of video toe als je Bewaar in Foto's kiest.",
  it: "SkySend aggiunge una foto o un video solo quando scegli Salva in Foto.",
  pl: "SkySend dodaje zdjęcie lub wideo tylko wtedy, gdy wybierzesz Zachowaj w Zdjęciach.",
  "pt-BR": "O SkySend só adiciona uma foto ou um vídeo quando você escolhe Salvar no Fotos.",
  "zh-Hans": "仅当你选择“存储到照片”时，SkySend 才会添加照片或视频。",
  "zh-Hant": "只有當你選擇「儲存到照片」時，SkySend 才會加入照片或影片。",
  ja: "SkySendは、「写真に保存」を選んだときにだけ写真やビデオを追加します。",
  ru: "SkySend добавляет фото или видео, только когда вы выбираете «Сохранить в Фото».",
  uk: "SkySend додає фото або відео, лише коли ви вибираєте «Зберегти у Фото».",
};

const config: ExpoConfig = {
  name: "SkySend",
  slug: "skysend",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  scheme: "skysend",
  userInterfaceStyle: "automatic",
  locales: Object.fromEntries(
    Object.entries(SAVE_PHOTOS).map(([language, text]) => [
      language,
      { ios: { NSPhotoLibraryAddUsageDescription: text } },
    ]),
  ),
  ios: {
    bundleIdentifier: ID,
    supportsTablet: true,
    infoPlist: {
      // To add a received photo or video. The app never asks to see the others.
      NSPhotoLibraryAddUsageDescription: SAVE_PHOTOS.en!,
      // The app brings its own encryption (OpenSSL, ML-KEM in JavaScript) and not the one of iOS.
      ITSAppUsesNonExemptEncryption: true,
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
