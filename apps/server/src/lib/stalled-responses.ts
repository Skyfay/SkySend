import type { Server } from "node:http";

/** How long a finished answer may at least wait in memory without a byte of it leaving. */
export const RESPONSE_STALL_MS = 60_000;

/**
 * Downloads stream from the storage and hold little in memory. A person may pause one for
 * minutes, so they are left alone.
 */
const DOWNLOAD_PATH = /^\/api\/(?:download\/|inbox\/[^/]+\/file\/)/;

/**
 * Closes the connection of a client that stops reading an answer. Every timeout of the server is
 * off for the sake of long uploads (see the end of index.ts), so without this an answer nobody
 * reads would stay in memory for as long as the connection is open.
 *
 * It starts once the whole answer is handed over, so an upload, whose answer comes last, is not
 * affected while it runs. The socket timeout of Node counts progress: it looks at the bytes still
 * queued and starts over when some of them left, so a slow client is fine. It looks only when it
 * runs out, so the connection closes one to two times `stallMs` after the last byte left. Nothing
 * has to turn it off again, since Node sets the keep-alive timeout as soon as the answer is out.
 */
export function closeStalledResponses(server: Server, stallMs = RESPONSE_STALL_MS): void {
  server.prependListener("request", (req, res) => {
    if (DOWNLOAD_PATH.test(req.url ?? "")) return;
    res.once("prefinish", () => {
      res.socket?.setTimeout(stallMs);
    });
  });
}
