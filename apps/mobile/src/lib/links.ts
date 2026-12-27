/**
 * The links made on this device, so they can be shared again or deleted. A link opens its share,
 * so the list is encrypted with a key that only the keychain of this device holds.
 */
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { fromBase64url, randomBytes, toBase64url } from "@skysend/crypto";
import { z } from "zod";
import { record } from "./diagnostics";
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
  /** A small version of the first picture, as a data address. It never leaves this list. */
  preview: z.string().optional(),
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
const document = (name: string) => new File(Paths.document, name);
const file = () => document("links.enc");
/** The next list is written here first, so a write that stops halfway never harms the list. */
const draft = () => document("links.new");
/** A list that cannot be opened keeps its content under this name, nothing writes over it. */
const LOST = /^links-lost-\d+\.enc$/;
const lostFiles = () =>
  Paths.document.list().filter((entry) => entry instanceof File && LOST.test(entry.name));

/** The key of the list, null when the keychain has none. Throws while the keychain is locked. */
async function storedKey(): Promise<CryptoKey | null> {
  const stored = await SecureStore.getItemAsync(KEY_NAME);
  if (!stored) return null;
  const bytes = fromBase64url(stored) as Uint8Array<ArrayBuffer>;
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function keyForWriting(): Promise<CryptoKey> {
  const known = await storedKey();
  if (known) return known;
  await SecureStore.setItemAsync(KEY_NAME, toBase64url(randomBytes(32)), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  const created = await storedKey();
  if (!created) throw new Error("The keychain did not keep the key");
  return created;
}

async function open(sealed: Uint8Array<ArrayBuffer>, key: CryptoKey): Promise<SavedLink[] | null> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.slice(0, IV_LENGTH) },
      key,
      sealed.slice(IV_LENGTH),
    );
    return z.array(linkSchema).parse(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    return null;
  }
}

/**
 * Reads the list. Throws when the device cannot give it out right now, like while it is locked,
 * and the list stays as it is. One that no key opens any more is set aside.
 */
async function read(): Promise<SavedLink[]> {
  // The app may have ended between taking the old list away and putting the new one there.
  const current = file().exists ? file() : draft();
  if (!current.exists) return [];
  const sealed = await current.bytes();
  const key = await storedKey();
  const list = key && (await open(sealed, key));
  if (list) return list;
  await current.move(document(`links-lost-${Date.now()}.enc`));
  return [];
}

async function write(list: readonly SavedLink[]): Promise<void> {
  const iv = randomBytes(IV_LENGTH) as Uint8Array<ArrayBuffer>;
  const plain = new TextEncoder().encode(JSON.stringify(list));
  const key = await keyForWriting();
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  const sealed = new Uint8Array(IV_LENGTH + body.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(body), IV_LENGTH);
  const next = draft();
  await next.write(sealed);
  await next.move(file(), { overwrite: true });
}

/** The list as the screens show it, with the changes that are not on disk yet. */
export const links = createStore<SavedLink[]>([]);
/** What is wrong with the list: `waiting` to read or write it, or an old one was `lost`. */
export const linksProblem = createStore<"waiting" | "lost" | null>(null);

type Edit = (list: SavedLink[]) => SavedLink[];
/** What the file holds, null until it could be read. */
let saved: SavedLink[] | null = null;
/** The changes that are not on disk yet, in their order. */
let edits: Edit[] = [];
const applied = () => edits.reduce((list, edit) => edit(list), saved ?? []);

/** Brings the file and the list together. What does not work now stays for the next try. */
async function sync(): Promise<void> {
  try {
    if (!saved) {
      saved = await read();
      links.set(applied());
    }
    while (edits.length > 0) {
      const count = edits.length;
      const next = applied();
      await write(next);
      saved = next;
      edits = edits.slice(count);
    }
    const lost = lostFiles().length > 0;
    linksProblem.set(lost ? "lost" : null);
    record({ event: "links", state: lost ? "lost" : "ok" });
  } catch {
    linksProblem.set("waiting");
    record({ event: "links", state: "waiting" });
  }
}

/** One after the other, so the last change is the one on disk. */
let queue: Promise<void> = Promise.resolve();
/** Reads the list, or tries again what did not work before. */
export const loadLinks = () => (queue = queue.then(sync));

/**
 * Changes the list. The screens show it at once, also while the file cannot be written, so a new
 * upload never loses its link because of the list.
 */
function change(edit: Edit): Promise<void> {
  edits = [...edits, edit];
  links.set(applied());
  return loadLinks();
}

/** Deletes the lists that nothing opens any more, once the person knows about them. */
export function dismissLost(): void {
  for (const lost of lostFiles()) lost.delete();
  linksProblem.set(null);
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
