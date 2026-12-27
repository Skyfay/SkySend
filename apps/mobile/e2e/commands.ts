/**
 * What the end-to-end tests ask the app on the device to do, and what it answers. Free of
 * anything of the phone, so `e2e/tests/support/device.ts` on the computer shares it.
 */
import type { NoteBlock, ReadBlock } from "@skysend/note-format";

/** The port of the test runner. `adb reverse` leads localhost of the device to the computer. */
export const CONTROL_PORT = 3168;

/** A file the runner offers under `/source/<id>`. */
export interface SourceFile {
  id: string;
  name: string;
}

interface Options {
  password?: string;
  /** Downloads of a file or views of a note. */
  limit?: number;
}

export interface Commands {
  sendFiles: {
    /** `cancelAfter` stops the upload once that many bytes are out. */
    input: Options & { server: string; files: SourceFile[]; cancelAfter?: number };
    output: { url: string };
  };
  /** Opens a link and hands every byte that arrived back to the runner. */
  receiveFiles: {
    input: { url: string; password?: string };
    output: { files: Array<{ id: string; name: string; size: number }> };
  };
  sendNote: { input: Options & { server: string; blocks: NoteBlock[] }; output: { url: string } };
  readNote: { input: { url: string; password?: string }; output: { blocks: ReadBlock[] } };
  deleteLink: { input: { url: string }; output: null };
  /** Asks the servers about every link. `gone` are the ones nobody can open any more. */
  refreshLinks: { input: null; output: { complete: boolean; gone: string[] } };
  /** Posts its codes to `/code` and says yes or no once another device joined. */
  pairSend: {
    input: { server: string; link: string; allow: boolean };
    output: { end: string };
  };
  pairReceive: { input: { server: string; code: string }; output: { link: string } };
  /** What lies on the device: the list of links, its file in base64, and everything received. */
  storage: { input: null; output: { links: string[]; sealed: string; received: string[] } };
  /** The primitives of the native crypto library, all bytes in base64. */
  crypto: {
    input: { key: string; iv: string; data: string; salt: string; password: string };
    output: { sha256: string; hmac: string; hkdf: string; aesGcm: string; argon2id: string };
  };
}

export type CommandName = keyof Commands;
export type Command = {
  [Name in CommandName]: { id: string; name: Name; input: Commands[Name]["input"] };
}[CommandName];

/** `error` is the code of an error of the app, otherwise the message of what it threw. */
export type Answer = { ok: true; output: unknown } | { ok: false; error: string };
