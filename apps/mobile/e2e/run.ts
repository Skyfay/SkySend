/** The commands of the end-to-end tests, on the code the screens of the app call. */
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { parsePairCode } from "@skysend/crypto";
import { fromBase64, receivePairedLink, startPairSender } from "@skysend/transfer";
import { nativeArgon2id } from "@/crypto";
import { apiFor } from "@/lib/api";
import { pickedFile, PICKED_FOLDER } from "@/lib/files";
import { refreshLinks } from "@/lib/link-status";
import { links, loadLinks, removeLink } from "@/lib/links";
import { pairKem } from "@/lib/pair-kem";
import { deleteReceived } from "@/lib/received";
import {
  deleteShare,
  findShare,
  readNoteBlocks,
  receiveFile,
  sendFiles,
  sendNote,
  unlockFile,
} from "@/lib/transfer";
import type { Command, CommandName, Commands, SourceFile } from "./commands";

type Input<Name extends CommandName> = Commands[Name]["input"];
type Output<Name extends CommandName> = Promise<Commands[Name]["output"]>;

const optionsOf = (input: { password?: string; limit?: number }) => ({
  expireSec: 3600,
  limit: input.limit ?? 10,
  password: input.password ?? "",
});

/** Where the picker of the app puts its copies. */
const picker = () => new Directory(Paths.cache, PICKED_FOLDER);

async function pick({ id, name }: SourceFile, control: string) {
  const folder = new Directory(picker(), id);
  folder.create({ intermediates: true, idempotent: true });
  const target = new File(folder, name);
  await File.createDownloadTask(`${control}/source/${id}`, target).downloadAsync();
  return pickedFile(target.uri, name, { image: false, photo: false });
}

async function send(input: Input<"sendFiles">, control: string): Output<"sendFiles"> {
  const config = await apiFor(input.server).fetchConfig();
  const picked = [];
  for (const file of input.files) picked.push(await pick(file, control));
  const { cancelAfter = Infinity } = input;
  const controller = new AbortController();
  const events = {
    onProgress: (loaded: number) => {
      if (loaded >= cancelAfter) controller.abort();
    },
    onSaving: () => {},
  };
  try {
    const link = await sendFiles(
      input.server,
      config,
      picked,
      optionsOf(input),
      events,
      controller.signal,
    );
    return { url: link.url };
  } finally {
    picker().delete();
  }
}

async function receive(
  { url, password = "" }: Input<"receiveFiles">,
  control: string,
): Output<"receiveFiles"> {
  const found = await findShare(url);
  if (found.kind !== "file") throw new Error("The link holds a note");
  const opened = await unlockFile(found.link, found.info, password);
  const download = await receiveFile(
    found.link,
    found.info,
    opened,
    { onProgress: () => {}, onDecrypting: () => {} },
    new AbortController().signal,
  );
  const files = [];
  for (const [i, { file, name, size }] of download.files.entries()) {
    const id = `${download.id}-${i}`;
    const { status } = await file.upload(`${control}/received/${id}`, {
      sessionType: "foreground",
    });
    if (status !== 200) throw new Error(`The test runner answered ${status}`);
    files.push({ id, name, size });
  }
  deleteReceived(new Set(download.files.map(({ id }) => id)));
  return { files };
}

async function write(input: Input<"sendNote">): Output<"sendNote"> {
  const config = await apiFor(input.server).fetchConfig();
  const link = await sendNote(input.server, config, input.blocks, optionsOf(input));
  return { url: link.url };
}

async function read({ url, password = "" }: Input<"readNote">): Output<"readNote"> {
  const found = await findShare(url);
  if (found.kind !== "note") throw new Error("The link holds files");
  return { blocks: await readNoteBlocks(found.link, found.info, password) };
}

async function remove({ url }: Input<"deleteLink">): Output<"deleteLink"> {
  const link = links.get().find((known) => known.url === url);
  if (!link) throw new Error("The app does not know this link");
  await deleteShare(link);
  await removeLink(link.id);
  return null;
}

async function refresh(): Output<"refreshLinks"> {
  const complete = await refreshLinks();
  const gone = links.get().filter((link) => link.gone);
  return { complete, gone: gone.map(({ url }) => url) };
}

/** What `usePairSender` does, with the answer of the person known before. */
function pairSend({ server, link, allow }: Input<"pairSend">, control: string): Output<"pairSend"> {
  return new Promise((resolve) => {
    const sender = startPairSender({
      api: apiFor(server),
      kem: pairKem,
      origin: server,
      link,
      events: {
        onCode: (code) => void fetch(`${control}/code`, { method: "POST", body: code }),
        onFailedAttempt: () => {},
        onConfirm: () => void (allow ? sender.confirm() : sender.reject()),
        onEnd: (end) => resolve({ end }),
      },
    });
  });
}

async function pairReceive({ server, code }: Input<"pairReceive">): Output<"pairReceive"> {
  const parsed = parsePairCode(code);
  if (!parsed.ok) throw new Error(parsed.error);
  const link = await receivePairedLink({
    api: apiFor(server),
    kem: pairKem,
    origin: server,
    code: parsed,
    device: { browser: "other", system: Platform.OS === "ios" ? "ios" : "android" },
  });
  return { link };
}

/** Every file and folder below a folder. */
const below = (folder: Directory): string[] =>
  folder
    .list()
    .flatMap((entry) => [entry.uri, ...(entry instanceof Directory ? below(entry) : [])]);

async function storage(): Output<"storage"> {
  await loadLinks();
  const list = new File(Paths.document, "links.enc");
  const received = new Directory(Paths.cache, "received");
  return {
    links: links.get().map(({ url }) => url),
    sealed: list.exists ? await list.base64() : "",
    received: received.exists ? below(received) : [],
  };
}

const toBase64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function primitives(input: Input<"crypto">): Output<"crypto"> {
  const { subtle } = crypto;
  const key = fromBase64(input.key);
  const iv = fromBase64(input.iv);
  const data = fromBase64(input.data);
  const salt = fromBase64(input.salt);
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const hmacKey = await subtle.importKey("raw", key, hmac, false, ["sign"]);
  const hkdfKey = await subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  const aesKey = await subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const info = new TextEncoder().encode("skysend-file-encryption");
  const hkdf = { name: "HKDF", hash: "SHA-256", salt, info };
  const password = new TextEncoder().encode(input.password);
  const params = { memory: 65_536, iterations: 3, parallelism: 1, hashLength: 32 };
  return {
    sha256: toBase64(await subtle.digest("SHA-256", data)),
    hmac: toBase64(await subtle.sign("HMAC", hmacKey, data)),
    hkdf: toBase64(await subtle.deriveBits(hkdf, hkdfKey, 256)),
    aesGcm: toBase64(await subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, aesKey, data)),
    argon2id: toBase64(await nativeArgon2id(password, salt, params)),
  };
}

export function run(command: Command, control: string): Promise<unknown> {
  switch (command.name) {
    case "sendFiles":
      return send(command.input, control);
    case "receiveFiles":
      return receive(command.input, control);
    case "sendNote":
      return write(command.input);
    case "readNote":
      return read(command.input);
    case "deleteLink":
      return remove(command.input);
    case "refreshLinks":
      return refresh();
    case "pairSend":
      return pairSend(command.input, control);
    case "pairReceive":
      return pairReceive(command.input);
    case "storage":
      return storage();
    case "crypto":
      return primitives(command.input);
  }
}
