import type { LoadRequestKem } from "@skysend/crypto";

/**
 * Loads the post-quantum hybrid of file requests. A dynamic import, so a page carries the code
 * only once it makes, fills or opens a request of the hybrid suite.
 */
export const loadRequestKem: LoadRequestKem = async () =>
  (await import("./request-kem-noble.js")).requestKem;
