/** What the person wants for new links, as far as a server offers it. */
import type { LinkDefaults } from "./settings";

export interface Offered {
  expireOptions: readonly number[];
  limitOptions: readonly number[];
  expireSec: number;
  limit: number;
}

/** The options a new link starts with: the wish of the person where the server offers it. */
export function startingOptions(wish: LinkDefaults, offered: Offered) {
  const pick = (wanted: number | null, options: readonly number[], fallback: number) =>
    wanted !== null && options.includes(wanted) ? wanted : fallback;
  return {
    expireSec: pick(wish.expireSec, offered.expireOptions, offered.expireSec),
    limit: pick(wish.limit, offered.limitOptions, offered.limit),
    usePassword: wish.password,
  };
}
