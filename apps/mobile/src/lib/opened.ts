import { createStore } from "./store";
import type { FoundShare } from "./transfer";

/** A link from outside of the app that nobody looked up yet. */
export type ArrivedLink = { kind: "arrived"; url: string };

/**
 * The share the page of a link shows. It stays out of the route, since a route ends up in the
 * saved state of the navigation and a link holds its key.
 */
export const opened = createStore<FoundShare | ArrivedLink | null>(null);
