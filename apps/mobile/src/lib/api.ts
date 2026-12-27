import { createApiClient, type ApiClient } from "@skysend/transfer";

/**
 * iOS names a POST body without a type a web form. The server takes chunks as they are, a proxy
 * in front of it may not, so bytes say that they are bytes.
 */
const fetchBytes: typeof fetch = (input, init) => {
  if (!(init?.body instanceof Uint8Array)) return fetch(input, init);
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/octet-stream");
  return fetch(input, { ...init, headers });
};

/** The API of an instance, like https://send.example.com, with the session of who is signed in. */
export function apiFor(server: string, session?: string): ApiClient {
  return createApiClient({ baseUrl: server, fetch: fetchBytes, bearer: session });
}
