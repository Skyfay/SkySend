import { ApiError } from "@skysend/transfer";
import i18n from "@/i18n";
import { CancelledError } from "./bytes";
import { formatBytes } from "./format";
import { AppError } from "./transfer";

/** The sentence for an error. The person never sees a stack or a status. */
export function problemText(err: unknown): string {
  const t = i18n.t;
  if (err instanceof AppError) {
    const { size, ...rest } = err.values;
    return t(`problem.${err.code}`, {
      ...rest,
      ...(typeof size === "number" ? { size: formatBytes(size) } : {}),
    });
  }
  if (err instanceof ApiError) {
    if ((err.status === 413 || err.status === 429) && /quota/i.test(err.message)) {
      return t("problem.quota");
    }
    if (err.status === 404 || err.status === 410) return t("problem.gone");
    if (err.status === 429) return t("problem.limited");
    if (err.status === 401) return t("signIn.expired");
    if (err.status === 403) return t("signIn.notAllowed");
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/^Invalid URL|fragment|URL path must be/.test(message)) return t("problem.invalidLink");
  if (/decrypt|truncation|base64url|HTTP 410|status 410/i.test(message))
    return t("problem.decrypt");
  if (
    /network|connect|resolve host|offline|timed out|unreachable|fetch failed|end of stream/i.test(
      message,
    )
  ) {
    return t("problem.network");
  }
  return t("problem.unknown", { message });
}

export const isCancelled = (err: unknown): boolean => err instanceof CancelledError;
