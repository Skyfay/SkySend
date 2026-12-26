import { File, Paths } from "expo-file-system";
import { trimTrailingSlashes } from "@skysend/transfer";
import { z } from "zod";
import { createStore } from "./store";

/** The settings hold no secret, so they are a plain file. */
const schema = z.object({ server: z.string().nullable() });
export type Settings = z.infer<typeof schema>;

const file = () => new File(Paths.document, "settings.json");

function load(): Settings {
  try {
    return schema.parse(JSON.parse(file().textSync()));
  } catch {
    return { server: null };
  }
}

export const settings = createStore<Settings>(load());

export function setServer(server: string): void {
  settings.set({ server });
  file().writeSync(JSON.stringify(settings.get()));
}

/** The origin of an address someone typed, https unless they say otherwise. Null for no address. */
export function serverFrom(text: string): string | null {
  const typed = trimTrailingSlashes(text.trim());
  if (!typed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    return url.hostname.includes(".") || url.hostname === "localhost" || url.port
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
