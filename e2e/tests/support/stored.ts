import { createDecipheriv, hkdfSync } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the server of a setup keeps, for tests that look at it or play a server that lies. */
const OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0);
const dataDir = (target: string) =>
  join(tmpdir(), `skysend-e2e-${target}${OFFSET ? `-${OFFSET}` : ""}`);

const Database = createRequire(import.meta.resolve("../../../apps/server/package.json"))(
  "better-sqlite3",
) as new (path: string) => {
  prepare(sql: string): { get(id: string): unknown; run(...values: unknown[]): unknown };
  close(): void;
};

const idOf = (link: string) => new URL(link).pathname.split("/").pop()!;

const open = (target: string) => new Database(join(dataDir(target), "db", "skysend.db"));

/**
 * Runs `change` on the ciphertext of a file and returns a function that puts it back. The size the
 * server announces changes along, so a shorter file is no broken download and only the checks of
 * the stream can tell.
 */
export async function tamperFile(target: string, link: string, change: (stored: Buffer) => Buffer) {
  const path = join(dataDir(target), "uploads", `${idOf(link)}.bin`);
  const stored = await readFile(path);
  const write = async (value: Buffer) => {
    await writeFile(path, value);
    const db = open(target);
    db.prepare("UPDATE uploads SET size = ? WHERE id = ?").run(value.length, idOf(link));
    db.close();
  };
  await write(change(Buffer.from(stored)));
  return () => write(stored);
}

type Column = "encrypted_meta" | "nonce" | "encrypted_content";

/** The same for an encrypted column of a file or a note in the database. */
export function tamperRow(
  target: string,
  link: string,
  column: Column,
  change: (stored: Buffer) => Buffer,
) {
  const table = new URL(link).pathname.startsWith("/note/") ? "notes" : "uploads";
  const db = open(target);
  const write = (value: Buffer) =>
    db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(value, idOf(link));
  const row = db.prepare(`SELECT ${column} AS value FROM ${table} WHERE id = ?`).get(idOf(link));
  const { value } = row as { value: Buffer };
  write(change(Buffer.from(value)));
  return () => {
    write(value);
    db.close();
  };
}

/**
 * Decrypts what the server stored for a file link, with nothing but node:crypto and the format as
 * the documentation describes it. A mistake in the shared crypto code that both sides make alike
 * shows here and nowhere else.
 */
export async function decryptStored(target: string, link: string) {
  const { salt, encryptedMeta, nonce } = (await (
    await fetch(new URL(`/api/info/${idOf(link)}`, link))
  ).json()) as { salt: string; encryptedMeta: string; nonce: string };
  const secret = Buffer.from(new URL(link).hash.slice(1), "base64url");
  const unseal = (info: string, iv: Buffer, sealed: Buffer) => {
    const key = Buffer.from(hkdfSync("sha256", secret, Buffer.from(salt, "base64url"), info, 32));
    const cipher = createDecipheriv("aes-256-gcm", key, iv);
    cipher.setAuthTag(sealed.subarray(-16));
    return Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
  };

  const stored = await readFile(join(dataDir(target), "uploads", `${idOf(link)}.bin`));
  const base = stored.subarray(0, 12);
  const records: Buffer[] = [];
  for (let at = 12, index = 0; at < stored.length; at += 65_536 + 16, index++) {
    const iv = Buffer.from(base);
    iv.writeUInt32BE((iv.readUInt32BE(8) ^ index) >>> 0, 8);
    records.push(unseal("skysend-file-encryption", iv, stored.subarray(at, at + 65_536 + 16)));
  }
  const metadata = JSON.parse(
    unseal(
      "skysend-metadata",
      Buffer.from(nonce, "base64"),
      Buffer.from(encryptedMeta, "base64"),
    ).toString("utf8"),
  ) as { name: string; size: number };
  return { data: Buffer.concat(records), metadata };
}
