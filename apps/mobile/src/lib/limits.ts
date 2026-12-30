/** What a server takes, for showing it: by its own word, or by the public list until it answers. */
import type { ServerConfig } from "@skysend/transfer";
import type { PublicInstance } from "./instances";

export interface Limits {
  file: KindLimits | null;
  note: KindLimits | null;
}

/** What is missing nobody said yet. Without a limit a value is 0. */
interface KindLimits {
  size?: number;
  /** Only for files. */
  count?: number;
  expiry?: number;
  /** Downloads or views. */
  uses?: number;
  perDay?: number;
  /** The seconds that count as a day. */
  window?: number;
}

/** The highest one, or 0 where the server also offers no limit at all. */
const most = (options: readonly number[]) => (options.includes(0) ? 0 : Math.max(...options));

/** Null while neither the server nor the list says anything. A kind that is off is null as well. */
export function limitsOf(
  config: ServerConfig | null,
  instance: PublicInstance | undefined,
): Limits | null {
  if (config) {
    const { enabledServices } = config;
    return {
      file: enabledServices.includes("file")
        ? {
            size: config.fileMaxSize,
            count: config.fileMaxFilesPerUpload,
            expiry: most(config.fileExpireOptions),
            uses: most(config.fileDownloadOptions),
            perDay: config.fileUploadQuotaBytes,
            window: config.fileUploadQuotaWindow,
          }
        : null,
      note: enabledServices.includes("note")
        ? {
            size: config.noteMaxSize,
            expiry: most(config.noteExpireOptions),
            uses: most(config.noteViewOptions),
            perDay: config.noteUploadQuotaBytes,
            window: config.noteUploadQuotaWindow,
          }
        : null,
    };
  }
  // The list says which services there are only when the server answered it.
  if (!instance?.enabledServices) return null;
  const { enabledServices } = instance;
  return {
    file: enabledServices.includes("file")
      ? {
          size: instance.fileMaxSize,
          count: instance.fileMaxFilesPerUpload,
          expiry: instance.fileMaxExpiry,
          uses: instance.fileMaxDownloads,
          perDay: instance.fileUploadQuotaBytes,
          window: instance.fileUploadQuotaWindow,
        }
      : null,
    // How often a note opens is missing: the list cannot tell whether that is without a limit.
    note: enabledServices.includes("note")
      ? { size: instance.noteMaxSize, expiry: instance.noteMaxExpiry }
      : null,
  };
}

/** For what a server asks for a password or a sign-in. */
export function neededFor(
  config: ServerConfig,
  what: "password" | "signIn",
): "nothing" | "files" | "notes" | "everything" {
  const [forFiles, forNotes] =
    what === "password"
      ? [config.forceFilePassword, config.forceNotePassword]
      : [config.oidcProtectFiles, config.oidcProtectNotes];
  const files = !config.enabledServices.includes("file") ? null : forFiles;
  const notes = !config.enabledServices.includes("note") ? null : forNotes;
  if (!files && !notes) return "nothing";
  // A kind that is off does not count.
  if (files !== false && notes !== false) return "everything";
  return files ? "files" : "notes";
}
