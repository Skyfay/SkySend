/** What the person wants for new links on a server, as far as the server offers it. */
import type { ServerConfig } from "@skysend/transfer";
import type { LinkDefaults, ServerDefaults } from "./settings";

export type ShareKind = keyof ServerDefaults;

export interface Offered {
  expireOptions: readonly number[];
  limitOptions: readonly number[];
  expireSec: number;
  limit: number;
  /** The server takes nothing without a password. */
  forcePassword: boolean;
}

/** What a server offers for one kind of link, and what it suggests. */
export const offeredBy = (config: ServerConfig, kind: ShareKind): Offered =>
  kind === "file"
    ? {
        expireOptions: config.fileExpireOptions,
        limitOptions: config.fileDownloadOptions,
        expireSec: config.fileDefaultExpire,
        limit: config.fileDefaultDownload,
        forcePassword: config.forceFilePassword,
      }
    : {
        expireOptions: config.noteExpireOptions,
        limitOptions: config.noteViewOptions,
        expireSec: config.noteDefaultExpire,
        limit: config.noteDefaultViews,
        forcePassword: config.forceNotePassword,
      };

/** The options a new link starts with: the wish of the person where the server offers it. */
export function startingOptions(wish: LinkDefaults, offered: Offered) {
  const { expireSec, limit } = stillOffered(wish, offered);
  return {
    expireSec: expireSec ?? offered.expireSec,
    limit: limit ?? offered.limit,
    usePassword: wish.password || offered.forcePassword,
  };
}

/** A wish without the values that a server took away. It then goes by its suggestion again. */
function stillOffered(wish: LinkDefaults, offered: Offered): LinkDefaults {
  const keep = (wanted: number | null, options: readonly number[]) =>
    wanted !== null && options.includes(wanted) ? wanted : null;
  return {
    ...wish,
    expireSec: keep(wish.expireSec, offered.expireOptions),
    limit: keep(wish.limit, offered.limitOptions),
  };
}

/** The defaults of a server after it changed what it offers. The same object when all still fits. */
export function defaultsThatFit(defaults: ServerDefaults, config: ServerConfig): ServerDefaults {
  const fitting = {
    file: stillOffered(defaults.file, offeredBy(config, "file")),
    note: stillOffered(defaults.note, offeredBy(config, "note")),
  };
  const same = (["file", "note"] as const).every(
    (kind) =>
      fitting[kind].expireSec === defaults[kind].expireSec &&
      fitting[kind].limit === defaults[kind].limit,
  );
  return same ? defaults : fitting;
}
