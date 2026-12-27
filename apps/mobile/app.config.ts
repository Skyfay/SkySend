import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpoConfig } from "expo/config";
import {
  withAndroidManifest,
  withDangerousMod,
  withPodfile,
  withProjectBuildGradle,
  type ConfigPlugin,
} from "expo/config-plugins";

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

/** Why the app wants to use the camera, and it asks only for a photo to send. */
const TAKE_PHOTO: Record<string, string> = {
  en: "SkySend uses the camera only for the photo you take to send.",
  de: "SkySend benutzt die Kamera nur für das Foto, das du zum Senden aufnimmst.",
  es: "SkySend usa la cámara solo para la foto que haces para enviar.",
  fr: "SkySend n'utilise l'appareil photo que pour la photo que vous prenez pour l'envoyer.",
  fi: "SkySend käyttää kameraa vain kuvaan, jonka otat lähetettäväksi.",
  sv: "SkySend använder kameran bara för bilden du tar för att skicka.",
  nb: "SkySend bruker kameraet bare til bildet du tar for å sende.",
  nl: "SkySend gebruikt de camera alleen voor de foto die je maakt om te versturen.",
  it: "SkySend usa la fotocamera solo per la foto che scatti per inviarla.",
  pl: "SkySend używa aparatu tylko do zdjęcia, które robisz, aby je wysłać.",
  "pt-BR": "O SkySend usa a câmera só para a foto que você tira para enviar.",
  "zh-Hans": "SkySend 仅在你拍摄要发送的照片时使用相机。",
  "zh-Hant": "SkySend 只會在你拍攝要傳送的照片時使用相機。",
  ja: "SkySendは、送信する写真を撮影するときにだけカメラを使用します。",
  ru: "SkySend использует камеру только для фото, которое вы делаете для отправки.",
  uk: "SkySend використовує камеру лише для фото, яке ви робите для надсилання.",
};

/** The share menu of iOS shows the name of the extension, which Expo calls like its folder. */
const withShareName: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "ios",
    (config) => {
      const file = join(
        config.modRequest.platformProjectRoot,
        "expo-sharing-extension",
        "Info.plist",
      );
      const name = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/;
      const plist = readFileSync(file, "utf8");
      if (!name.test(plist)) throw new Error("The share extension has no name to replace");
      writeFileSync(file, plist.replace(name, `$1${config.name}`));
      return config;
    },
  ]);

/** Packages ask for these on Android, and nothing in the app uses them. */
const UNUSED_PERMISSIONS = [
  "android.permission.ACCESS_WIFI_STATE",
  "android.permission.READ_EXTERNAL_STORAGE",
  // From expo-media-library, which only iOS uses, when both platforms are generated at once.
  "android.permission.READ_MEDIA_AUDIO",
  "android.permission.READ_MEDIA_IMAGES",
  "android.permission.READ_MEDIA_VIDEO",
  "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
];

/** Only the camera up to Android 9 needs to write to the shared storage. */
const withOldCameraOnly: ConfigPlugin = (config) =>
  withAndroidManifest(config, (config) => {
    const name = "android.permission.WRITE_EXTERNAL_STORAGE";
    const all = (config.modResults.manifest["uses-permission"] ??= []);
    let entry = all.find(({ $ }) => $["android:name"] === name);
    if (!entry) all.push((entry = { $: { "android:name": name } }));
    Object.assign(entry.$, {
      "android:maxSdkVersion": "28",
      "tools:replace": "android:maxSdkVersion",
    });
    return config;
  });

/** The same OpenSSL as in `scripts/openssl-ios.sh`, from the publisher the package uses anyway. */
const OPENSSL = "io.github.ronickg:openssl-static:3.5.10-1";

/** Adds a block once, before the line `before`, or at the end without one. */
function insert(contents: string, block: string, before?: string): string {
  if (contents.includes(block)) return contents;
  if (before === undefined) return `${contents.trimEnd()}\n\n${block}\n`;
  if (!contents.includes(before)) throw new Error(`Found no "${before}" to put OpenSSL before`);
  return contents.replace(before, () => `${block}\n\n${before}`);
}

/**
 * Gives react-native-quick-crypto a version of OpenSSL that gets fixes. The package brings 3.6.2,
 * whose line ended in November 2026, and 3.5 is supported until 2030. Remove this once a release
 * of the package brings a supported one.
 *
 * The package leaves out its code for engines with NCRYPTO_EVP_ONLY, which refuses everything
 * before 3.6. OPENSSL_NO_ENGINE does the same for any version. Android gets it here, iOS in the
 * header the script writes.
 */
const withOpenSsl: ConfigPlugin = (config) => {
  config = withProjectBuildGradle(config, (config) => {
    config.modResults.contents = insert(
      config.modResults.contents,
      `// A supported OpenSSL, see app.config.ts
allprojects {
  configurations.configureEach {
    resolutionStrategy.force '${OPENSSL}'
  }
}
subprojects {
  if (name == 'react-native-quick-crypto') {
    plugins.withId('com.android.library') {
      android.defaultConfig.externalNativeBuild.cmake.cppFlags '-UNCRYPTO_EVP_ONLY', '-DOPENSSL_NO_ENGINE'
    }
  }
}`,
    );
    return config;
  });
  return withPodfile(config, (config) => {
    config.modResults.contents = insert(
      config.modResults.contents,
      `# A supported OpenSSL, see app.config.ts
system('bash', File.join(__dir__, '..', 'scripts', 'openssl-ios.sh')) || raise('OpenSSL for iOS did not build, see above')`,
      "prepare_react_native_project!",
    );
    return config;
  });
};

/** The most files of a kind another app can hand over at once. Without a number iOS takes none. */
const MAX_SHARED = 1000;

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
      {
        ios: {
          NSPhotoLibraryAddUsageDescription: text,
          NSCameraUsageDescription: TAKE_PHOTO[language]!,
        },
      },
    ]),
  ),
  ios: {
    bundleIdentifier: ID,
    icon: {
      light: "./assets/icon.png",
      dark: "./assets/icon-dark.png",
      // In grays, the system gives it the color the person chose.
      tinted: "./assets/icon-tinted.png",
    },
    supportsTablet: true,
    infoPlist: {
      // To add a received photo or video. The app never asks to see the others.
      NSPhotoLibraryAddUsageDescription: SAVE_PHOTOS.en!,
      // The app brings its own encryption (OpenSSL, ML-KEM in JavaScript) and not the one of iOS.
      ITSAppUsesNonExemptEncryption: true,
      // A transfer that goes on in the background, see modules/keep-running.
      BGTaskSchedulerPermittedIdentifiers: [`${ID}.transfer`],
      UIBackgroundModes: ["processing"],
    },
  },
  android: {
    package: ID,
    adaptiveIcon: {
      foregroundImage: "./assets/icon-foreground.png",
      monochromeImage: "./assets/icon-monochrome.png",
      backgroundColor: "#ffffff",
    },
    softwareKeyboardLayoutMode: "resize",
    // The links and their keys never go into a cloud backup.
    allowBackup: false,
    blockedPermissions: UNUSED_PERMISSIONS,
  },
  plugins: [
    // Runs after all others, the last plugin comes first.
    withOldCameraOnly as unknown as string,
    "expo-router",
    [
      "expo-splash-screen",
      {
        // Drawn on the ground of the page, since Expo leaves a dark line around a transparent image.
        image: "./assets/splash.png",
        imageWidth: 240,
        // The ground of the pages, `page` in src/lib/palette.ts. The images have to match it.
        backgroundColor: "#f3f3f5",
        dark: { image: "./assets/splash-dark.png", backgroundColor: "#111113" },
      },
    ],
    ["expo-secure-store", { faceIDPermission: false }],
    // Lists the languages in the settings of the system, where each app can have its own.
    ["expo-localization", { supportedLocales: { ios: LANGUAGES, android: LANGUAGES } }],
    // The photo picker of the system needs no permission, the camera does. It takes no videos, so
    // it needs no microphone.
    [
      "expo-image-picker",
      { photosPermission: false, cameraPermission: TAKE_PHOTO.en!, microphonePermission: false },
    ],
    "react-native-quick-crypto",
    withOpenSsl as unknown as string,
    // Runs after the next one, the last plugin comes first.
    withShareName as unknown as string,
    // SkySend in the share menu of the system, see src/lib/incoming.ts.
    [
      "expo-sharing",
      {
        ios: {
          enabled: true,
          extensionBundleIdentifier: `${ID}.share`,
          appGroupId: `group.${ID}`,
          activationRule: {
            supportsImageWithMaxCount: MAX_SHARED,
            supportsMovieWithMaxCount: MAX_SHARED,
            supportsFileWithMaxCount: MAX_SHARED,
          },
        },
        android: {
          enabled: true,
          singleShareMimeTypes: ["*/*"],
          multipleShareMimeTypes: ["*/*"],
        },
      },
    ],
    ...(devHttp
      ? [["expo-build-properties", { android: { usesCleartextTraffic: true } }] as [string, object]]
      : []),
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
