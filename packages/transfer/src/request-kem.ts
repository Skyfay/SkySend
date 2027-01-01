import type { LoadRequestKem } from "@skysend/crypto";

/**
 * Loads the post-quantum hybrid of file requests. A dynamic import, so a page loads the code only
 * once it makes or opens a request of the hybrid suite. The upload worker of the web app is built
 * as one file and always has it.
 */
export const loadRequestKem: LoadRequestKem = async () =>
  (await import("./request-kem-noble.js")).requestKem;
