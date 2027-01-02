/**
 * The encryption suites of file requests, and which of them are in use. The suite byte opens
 * the upload link and the vault, so a link always says which one it was made with.
 *
 * Making requests and opening them are two switches on purpose. A suite first stops being made,
 * and its links keep working until the last request made with it is gone. To retire the P-256
 * suite, take it out of READABLE_REQUEST_SUITES. An instance can do it earlier for itself with
 * FILE_REQUEST_P256, see apps/server/src/lib/config.ts.
 */

/** HPKE with DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM. */
export const REQUEST_SUITE_P256 = 0x01;
/** HPKE with MLKEM1024-P384, HKDF-SHA384, AES-256-GCM. */
export const REQUEST_SUITE_HYBRID = 0x02;

export type RequestSuite = typeof REQUEST_SUITE_P256 | typeof REQUEST_SUITE_HYBRID;

/** The suite every new request is made with. Nothing ever falls back to another one. */
export const NEW_REQUEST_SUITE: RequestSuite = REQUEST_SUITE_HYBRID;

/** The suites this version still opens, for sending into a request and for reading an inbox. */
export const READABLE_REQUEST_SUITES: readonly RequestSuite[] = [
  REQUEST_SUITE_P256,
  REQUEST_SUITE_HYBRID,
];

/** The highest suite byte a later version may use. Anything above it is a broken link. */
const MAX_SUITE = 0x0f;

/**
 * A request made with a suite this version does not open. `reason` is "newer" for one from a
 * later version, which an update opens, and "retired" for one that is no longer supported.
 */
export class RequestSuiteError extends Error {
  override name = "RequestSuiteError";
  constructor(readonly reason: "newer" | "retired") {
    super(
      reason === "newer"
        ? "This file request needs a newer version of SkySend"
        : "This file request uses an encryption that is no longer supported",
    );
  }
}

/** The suite of a byte, if `readable` has it. Throws a RequestSuiteError, or for no suite at all. */
export function readableSuite(
  byte: number | undefined,
  readable: readonly RequestSuite[] = READABLE_REQUEST_SUITES,
): RequestSuite {
  const suite = readable.find((known) => known === byte);
  if (suite !== undefined) return suite;
  if (byte === REQUEST_SUITE_P256 || byte === REQUEST_SUITE_HYBRID) {
    throw new RequestSuiteError("retired");
  }
  if (byte !== undefined && byte > REQUEST_SUITE_HYBRID && byte <= MAX_SUITE) {
    throw new RequestSuiteError("newer");
  }
  throw new Error("Not a request suite");
}
