/** What leaves the app through the clipboard. All of it was encrypted before, so Android never shows it. */
import * as Clipboard from "expo-clipboard";

/** How long iOS keeps a copied password. */
const SECRET_MS = 5 * 60_000;

/** Copies a link or the text of a note. On iOS it reaches the other devices of the person too. */
export const copyText = (text: string) =>
  Clipboard.setStringAsync(text, { android: { isSensitive: true } });

/** Copies a password or a private key. On iOS it stays on this device and is gone after a while. */
export const copySecret = (text: string) =>
  Clipboard.setStringAsync(text, {
    android: { isSensitive: true },
    ios: { localOnly: true, expiresAt: new Date(Date.now() + SECRET_MS) },
  });
