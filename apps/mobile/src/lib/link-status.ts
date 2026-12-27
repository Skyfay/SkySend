/** Asks the servers how the links of the list are doing. */
import { ApiError } from "@skysend/transfer";
import { apiFor } from "./api";
import { withTimeout } from "./bytes";
import { links, loadLinks, updateLinks, type LinkStatus, type SavedLink } from "./links";

/** What the server says about a link, null when it does not answer. Looking uses up nothing. */
async function statusOf(link: SavedLink): Promise<LinkStatus | null> {
  const api = apiFor(link.server);
  try {
    const used =
      link.type === "file"
        ? (await withTimeout(api.fetchInfo(link.id))).downloadCount
        : (await withTimeout(api.fetchNoteInfo(link.id))).viewCount;
    return { used, gone: false };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
      return { used: link.used ?? 0, gone: true };
    }
    return null;
  }
}

/** Servers limit how often one address may ask, so only a few requests run at once. */
const AT_ONCE = 4;

/** Refreshes every link that can still be open. False when a server did not answer. */
export async function refreshLinks(): Promise<boolean> {
  await loadLinks();
  const waiting = links.get().filter((link) => !link.gone && link.expiresAt > Date.now());
  const found = new Map<string, LinkStatus>();
  let complete = true;
  const worker = async () => {
    for (let link = waiting.shift(); link; link = waiting.shift()) {
      const status = await statusOf(link);
      if (status) found.set(link.id, status);
      else complete = false;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  await updateLinks(found);
  return complete;
}
