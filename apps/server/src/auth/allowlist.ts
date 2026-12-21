import type { Config } from "../lib/config.js";
import type { OidcUser } from "./types.js";

export function isEmailAllowed(config: Config, user: OidcUser): boolean {
  const allowed =
    config.OIDC_ALLOWED_EMAILS?.split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean) ?? [];
  return !config.OIDC_ALLOWED_EMAILS?.trim() || allowed.includes(user.email.trim().toLowerCase());
}

export function isVerifiedEmailAllowed(
  config: Config,
  user: OidcUser,
  claims: Record<string, unknown>,
): boolean {
  if (!isEmailAllowed(config, user)) return false;
  return !config.OIDC_ALLOWED_EMAILS?.trim() || claims["email_verified"] === true;
}
