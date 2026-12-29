import { createStore } from "./store";
import type { FoundShare } from "./transfer";

/**
 * The share the receive tab shows. It stays out of the route, since a route ends up in the
 * saved state of the navigation and a link holds its key.
 */
export const opened = createStore<FoundShare | null>(null);
