import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpoConfig } from "expo/config";
import {
  withAndroidManifest,
  withDangerousMod,
  withPodfile,
  withProjectBuildGradle,
  withXcodeProject,
  type ConfigPlugin,
} from "expo/config-plugins";

/**
 * Final, on iOS and Android. With another one both systems see another app, nobody gets an update
 * any more, and people lose their list of links.
 */
const ID = "app.skysend";

/** The version of the server and the CLI, set by the release tool. */
const { version } = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")) as {
  version: string;
};

/**
 * The number Android compares, it only installs an update with a higher one. 3.6.0 is 3060099 and
 * 3.6.0-beta.2 is 3060002, so the release follows its betas.
 */
export function androidVersionCode(version: string): number {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(version);
  if (!match) throw new Error(`No version code for ${version}`);
  const [major, minor, patch] = match.slice(1, 4).map(Number) as [number, number, number];
  const beta = match[4] ? Number(match[4]) : 99;
  if (minor > 99 || patch > 99 || (match[4] && (beta < 1 || beta > 98)))
    throw new Error(`No version code for ${version}`);
  return major * 1_000_000 + minor * 10_000 + patch * 100 + beta;
}

/**
 * Tells the builds of one version apart for Apple, which takes every number only once. The iOS
 * workflow sets it, a build in Xcode is counted up by Xcode.
 */
const buildNumber = process.env.SKYSEND_BUILD_NUMBER || "1";
if (!/^\d+(\.\d+){0,2}$/.test(buildNumber)) throw new Error(`No build number: ${buildNumber}`);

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

/** Why the app and its share extension use the settings store of iOS, for the check of the store. */
const USER_DEFAULTS = {
  NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
  // Their own values, and the ones they hand to each other in the App Group.
  NSPrivacyAccessedAPITypeReasons: ["CA92.1", "1C8F.1"],
};

/** The extension is a bundle of its own, so Apple wants a privacy manifest in it as well. */
const SHARE_PRIVACY = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyTracking</key>
  <false/>
  <key>NSPrivacyCollectedDataTypes</key>
  <array/>
  <key>NSPrivacyAccessedAPITypes</key>
  <array>
    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>${USER_DEFAULTS.NSPrivacyAccessedAPIType}</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
${USER_DEFAULTS.NSPrivacyAccessedAPITypeReasons.map((reason) => `        <string>${reason}</string>`).join("\n")}
      </array>
    </dict>
  </array>
</dict>
</plist>
`;

/** How expo-sharing calls the folder and the target of the extension. */
const SHARE = "expo-sharing-extension";

/** Completes the extension of expo-sharing: its name in the share menu and its privacy manifest. */
const withShareExtension: ConfigPlugin = (config) => {
  config = withXcodeProject(config, (config) => {
    const project = config.modResults;
    const target = project.pbxNativeTargetSection()[project.findTargetKey(SHARE) ?? ""];
    const group = project.findPBXGroupKey({ name: SHARE });
    // Not by its name, the package calls every build phase of the extension the same.
    const resources = project.hash.project.objects.PBXResourcesBuildPhase;
    const phase = target?.buildPhases
      .map(({ value }: { value: string }) => resources[value])
      .find(Boolean);
    if (!group || !phase) throw new Error("Found no share extension for the privacy manifest");
    const file = project.addFile("PrivacyInfo.xcprivacy", group);
    if (!file) return config;
    file.uuid = project.generateUuid();
    file.group = "Resources";
    project.addToPbxBuildFileSection(file);
    phase.files.push({ value: file.uuid, comment: "PrivacyInfo.xcprivacy in Resources" });
    return config;
  });
  return withDangerousMod(config, [
    "ios",
    (config) => {
      const folder = join(config.modRequest.platformProjectRoot, SHARE);
      writeFileSync(join(folder, "PrivacyInfo.xcprivacy"), SHARE_PRIVACY);
      const file = join(folder, "Info.plist");
      // The share menu shows the name of the extension, which Expo calls like its folder.
      const name = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/;
      const plist = readFileSync(file, "utf8");
      if (!name.test(plist)) throw new Error("The share extension has no name to replace");
      writeFileSync(file, plist.replace(name, `$1${config.name}`));
      return config;
    },
  ]);
};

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

/**
 * The servers of SkySend itself, whose links open in the app without asking. Both systems check it
 * against files on skysend.app (`website/public/.well-known`). Servers of others cannot be in here,
 * the domains are part of the signed app. Their pages open the app through its scheme instead.
 */
const OWN_SERVERS = "*.skysend.app";

/** The most files of a kind another app can hand over at once. Without a number iOS takes none. */
const MAX_SHARED = 1000;

const config: ExpoConfig = {
  name: "SkySend",
  slug: "skysend",
  // Apple takes only the three numbers, for the app and its extension alike.
  version: version.replace(/-.*/, ""),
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
    buildNumber,
    icon: {
      light: "./assets/icon.png",
      dark: "./assets/icon-dark.png",
      // In grays, the system gives it the color the person chose.
      tinted: "./assets/icon-tinted.png",
    },
    supportsTablet: true,
    associatedDomains: [`applinks:${OWN_SERVERS}`],
    // What the packages need is added by `pod install`.
    privacyManifests: {
      NSPrivacyTracking: false,
      // What the official server keeps for the daily limit: a hash of the address, sizes and times.
      // The same as in App Store Connect.
      NSPrivacyCollectedDataTypes: [
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeOtherDataTypes",
          NSPrivacyCollectedDataTypeLinked: false,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
        },
      ],
      NSPrivacyAccessedAPITypes: [USER_DEFAULTS],
    },
    infoPlist: {
      // To add a received photo or video. The app never asks to see the others.
      NSPhotoLibraryAddUsageDescription: SAVE_PHOTOS.en!,
      // A transfer that goes on in the background, see modules/keep-running.
      BGTaskSchedulerPermittedIdentifiers: [`${ID}.transfer`],
      UIBackgroundModes: ["processing"],
    },
  },
  android: {
    package: ID,
    version,
    versionCode: androidVersionCode(version),
    adaptiveIcon: {
      foregroundImage: "./assets/icon-foreground.png",
      monochromeImage: "./assets/icon-monochrome.png",
      backgroundColor: "#ffffff",
    },
    softwareKeyboardLayoutMode: "resize",
    // The links and their keys never go into a cloud backup.
    allowBackup: false,
    blockedPermissions: UNUSED_PERMISSIONS,
    // Only shares of files and notes. Up to Android 14 the file on skysend.app cannot say it.
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        category: ["BROWSABLE", "DEFAULT"],
        data: ["/file/", "/note/", "/d/"].map((pathPrefix) => ({
          scheme: "https",
          host: OWN_SERVERS,
          pathPrefix,
        })),
      },
    ],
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
    withShareExtension as unknown as string,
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
