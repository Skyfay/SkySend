/**
 * The links made on this device, so they can be shared again or deleted. A link opens its share,
 * so the list is encrypted with a key that only the keychain of this device holds.
 */
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { fromBase64url, randomBytes, toBase64url } from "@skysend/crypto";
import { z } from "zod";
import { createStore } from "./store";

const linkSchema = z.object({
  id: z.string(),
  type: z.enum(["file", "note"]),
  server: z.string(),
  /** The share link with its key in the fragment. */
  url: z.string(),
  ownerToken: z.string(),
  /** Empty for a note. */
  names: z.array(z.string()),
  size: z.number(),
  limit: z.number(),
  hasPassword: z.boolean(),
  expiresAt: z.number(),
  /** How often it was opened, as the server last said. */
  used: z.number().optional(),
  /** The server no longer has it: used up, deleted or expired. */
  gone: z.boolean().optional(),
});
export type SavedLink = z.infer<typeof linkSchema>;
export type LinkStatus = Required<Pick<SavedLink, "used" | "gone">>;

/** Whether nobody can open a link any more. */
export const isOver = (link: SavedLink, now: number): boolean =>
  link.gone === true || link.expiresAt <= now;

const KEY_NAME = "links-key";
const IV_LENGTH = 12;
const file = () => new File(Paths.document, "links.enc");

async function listKey(): Promise<CryptoKey> {
  let stored = await SecureStore.getItemAsync(KEY_NAME);
  if (!stored) {
    stored = toBase64url(randomBytes(32));
    await SecureStore.setItemAsync(KEY_NAME, stored, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }
  const bytes = fromBase64url(stored) as Uint8Array<ArrayBuffer>;
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export const links = createStore<SavedLink[]>([]);

async function load(): Promise<void> {
  if (!file().exists) return;
  try {
    const sealed = await file().bytes();
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.slice(0, IV_LENGTH) },
      await listKey(),
      sealed.slice(IV_LENGTH),
    );
    links.set(z.array(linkSchema).parse(JSON.parse(new TextDecoder().decode(plain))));
  } catch {
    // A list from a device whose keychain is gone opens nothing. It starts over.
  }
}

/** Reading the list, once per start. A change waits for it, so it never writes over the list. */
let loading: Promise<void> | undefined;
export const loadLinks = () => (loading ??= load());

/** One write after the other, so the last change is the one on disk. */
let queue: Promise<void> = Promise.resolve();

function change(edit: (list: SavedLink[]) => SavedLink[]): Promise<void> {
  queue = queue
    .catch(() => {})
    .then(async () => {
      await loadLinks();
      links.set(edit(links.get()));
      const iv = randomBytes(IV_LENGTH) as Uint8Array<ArrayBuffer>;
      const plain = new TextEncoder().encode(JSON.stringify(links.get()));
      const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await listKey(), plain);
      const sealed = new Uint8Array(IV_LENGTH + body.byteLength);
      sealed.set(iv);
      sealed.set(new Uint8Array(body), IV_LENGTH);
      await file().write(sealed);
    });
  return queue;
}

export const addLink = (link: SavedLink) => change((list) => [link, ...list]);
export const forgetLinks = (ids: readonly string[]) =>
  change((list) => list.filter((link) => !ids.includes(link.id)));
export const removeLink = (id: string) => forgetLinks([id]);

/** Notes what the servers said. Writes nothing when it is what the list says already. */
export async function updateLinks(found: ReadonlyMap<string, LinkStatus>): Promise<void> {
  const differs = (link: SavedLink) => {
    const status = found.get(link.id);
    return status && (status.used !== link.used || status.gone !== (link.gone ?? false));
  };
  if (!links.get().some(differs)) return;
  await change((list) => list.map((link) => ({ ...link, ...found.get(link.id) })));
}
