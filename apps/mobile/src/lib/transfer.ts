/** Sending and receiving, on top of the core the web app and the CLI use as well. */
import { File, type Directory } from "expo-file-system";
import {
  generateSalt,
  generateSecret,
  meetsPasswordMinimum,
  type FileMetadata,
} from "@skysend/crypto";
import {
  NOTE_KIND,
  padNote,
  serializeNote,
  type NoteBlock,
  type ReadBlock,
} from "@skysend/note-format";
import {
  ApiError,
  archiveMetadata,
  archiveMetadataFits,
  buildShareLink,
  createEncryptedNote,
  decryptedStream,
  decryptUploadMetadata,
  keysFromLink,
  openNote,
  parseShareLink,
  plaintextOf,
  sanitizeFilename,
  uniqueNames,
  uploadEncrypted,
  withUnlockedMeta,
  type ApiClient,
  type LinkKeys,
  type NoteInfo,
  type ServerConfig,
  type ShareLink,
  type UploadInfo,
} from "@skysend/transfer";
import { z } from "zod";
import { nativeArgon2id } from "@/crypto";
import { apiFor } from "./api";
import { abortable, CancelledError, joinParts, zipName } from "./bytes";
import { refreshConfig } from "./config";
import { streamFile, writeStream, type PickedFile } from "./files";
import { addLink, type SavedLink } from "./links";
import { smallPicture } from "./preview";
import { keepFile, keepUnzipped, newDownloadFolder, type Received } from "./received";
import { dropSession, tokenFor } from "./session";

/** A problem the app has a sentence for, `problem.<code>` in the translations. */
export class AppError extends Error {
  constructor(
    public readonly code:
      "tooMany" | "tooLarge" | "namesTooLong" | "password" | "wrongPassword" | "oldServer",
    public readonly values: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** How a link is limited: how long it lives, how often it opens and its password, "" for none. */
export interface ShareOptions {
  expireSec: number;
  limit: number;
  password: string;
}

function checkPassword(password: string, forced: boolean): void {
  if (password ? !meetsPasswordMinimum(password) : forced) throw new AppError("password");
}

/**
 * Sends with the session of the server where it asks for one, and only there. A session the server
 * no longer takes is gone, so the page offers to sign in again.
 */
async function asUser<T>(
  server: string,
  guarded: boolean,
  send: (api: ApiClient) => Promise<T>,
): Promise<T> {
  const session = guarded ? await tokenFor(server) : undefined;
  try {
    return await send(apiFor(server, session));
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await dropSession(server);
      // The server may ask for a sign-in only since the app read its settings.
      void refreshConfig();
    }
    throw err;
  }
}

export interface SendEvents {
  onProgress: (loaded: number, total: number) => void;
  /** Every byte is out, the server still writes them. */
  onSaving: () => void;
}

/** Encrypts and uploads files, several of them as one zip, and keeps the link in the list. */
export async function sendFiles(
  server: string,
  config: ServerConfig,
  files: readonly PickedFile[],
  options: ShareOptions,
  events: SendEvents,
  signal: AbortSignal,
): Promise<SavedLink> {
  checkPassword(options.password, config.forceFilePassword);
  if (files.length > config.fileMaxFilesPerUpload) {
    throw new AppError("tooMany", { count: config.fileMaxFilesPerUpload });
  }
  const names = uniqueNames(files.map((file) => file.name));
  let metadata: FileMetadata;
  if (files.length === 1) {
    metadata = {
      type: "single",
      name: names[0]!,
      size: files[0]!.size,
      mimeType: "application/octet-stream",
    };
  } else {
    const entries = names.map((name, i) => ({ name, size: files[i]!.size }));
    if (!archiveMetadataFits(entries)) throw new AppError("namesTooLong");
    metadata = archiveMetadata(entries);
  }
  const plaintext = plaintextOf(files, metadata);
  if (plaintext.size > config.fileMaxSize) {
    await plaintext.stream.cancel();
    throw new AppError("tooLarge", { size: config.fileMaxSize });
  }

  const result = await asUser(server, config.oidcProtectFiles, (api) =>
    uploadEncrypted({
      // No WebSocket: the one of React Native does not tell how much it still has to send, so a
      // large file would pile up in memory. Chunk requests wait for the network.
      api,
      chunkBody: joinParts,
      config,
      secret: generateSecret(),
      salt: generateSalt(),
      password: options.password,
      argon2id: nativeArgon2id,
      maxDownloads: options.limit,
      expireSec: options.expireSec,
      fileCount: files.length,
      metadata,
      plaintext: { size: plaintext.size, stream: abortable(plaintext.stream, signal) },
      signal,
      onProgress: events.onProgress,
      onPhase: (phase) => {
        if (phase === "saving-meta") events.onSaving();
      },
    }),
  ).catch((err: unknown) => {
    throw signal.aborted ? new CancelledError() : err;
  });
  if (result.kind !== "share") throw new Error("The server treated the upload as a file request");
  const link: SavedLink = {
    id: result.id,
    type: "file",
    server,
    url: buildShareLink(server, "file", result.id, result.effectiveSecret),
    ownerToken: result.ownerToken,
    names,
    size: files.reduce((sum, file) => sum + file.size, 0),
    limit: options.limit,
    hasPassword: options.password !== "",
    expiresAt: Date.now() + options.expireSec * 1000,
    preview: await smallPicture(files),
  };
  if (signal.aborted) {
    await deleteShare(link).catch(() => {});
    throw new CancelledError();
  }
  await addLink(link);
  return link;
}

/** Encrypts blocks as one note and keeps its link in the list. */
export async function sendNote(
  server: string,
  config: ServerConfig,
  blocks: readonly NoteBlock[],
  options: ShareOptions,
): Promise<SavedLink> {
  checkPassword(options.password, config.forceNotePassword);
  if (!config.noteBlocks) throw new AppError("oldServer");
  const document = serializeNote(blocks);
  const plaintext = padNote(document);
  const size = new TextEncoder().encode(plaintext).byteLength;
  if (size > config.noteMaxSize) throw new AppError("tooLarge", { size: config.noteMaxSize });
  const note = await asUser(server, config.oidcProtectNotes, (api) =>
    createEncryptedNote({
      api,
      plaintext,
      contentType: NOTE_KIND,
      maxViews: options.limit,
      expireSec: options.expireSec,
      password: options.password,
      argon2id: nativeArgon2id,
    }),
  );
  const link: SavedLink = {
    id: note.id,
    type: "note",
    server,
    url: buildShareLink(server, "note", note.id, note.effectiveSecret),
    ownerToken: note.ownerToken,
    names: [],
    size: new TextEncoder().encode(document).byteLength,
    limit: options.limit,
    hasPassword: note.hasPassword,
    expiresAt: Date.now() + options.expireSec * 1000,
  };
  await addLink(link);
  return link;
}

/** Deletes a share on its server. One that is gone already counts as deleted. */
export async function deleteShare(link: SavedLink): Promise<void> {
  const api = apiFor(link.server);
  try {
    if (link.type === "file") await api.deleteUpload(link.id, link.ownerToken);
    else await api.deleteNote(link.id, link.ownerToken);
  } catch (err) {
    if (!(err instanceof Error && "status" in err && (err.status === 404 || err.status === 410))) {
      throw err;
    }
  }
}

/** A share behind a link, before its password. */
export type FoundShare =
  | { kind: "file"; link: ShareLink; info: UploadInfo }
  | { kind: "note"; link: ShareLink; info: NoteInfo };

export async function findShare(url: string): Promise<FoundShare> {
  const link = parseShareLink(url.trim(), ["file", "note"]);
  const api = apiFor(link.server);
  return link.type === "file"
    ? { kind: "file", link, info: await api.fetchInfo(link.id) }
    : { kind: "note", link, info: await api.fetchNoteInfo(link.id) };
}

export interface OpenedFile {
  keys: LinkKeys;
  metadata: FileMetadata;
}

/** Derives the keys of an upload, checks its password and decrypts its metadata. */
export async function unlockFile(
  link: ShareLink,
  info: UploadInfo,
  password: string,
): Promise<OpenedFile> {
  const keys = await keysFromLink(
    link.secret,
    info.salt,
    info.hasPassword
      ? { password, saltB64: info.passwordSalt ?? "", argon2id: nativeArgon2id }
      : undefined,
  );
  let known = info;
  if (info.hasPassword) {
    const unlocked = await apiFor(link.server).verifyPassword(link.id, keys.authToken);
    if (!unlocked) throw new AppError("wrongPassword");
    known = withUnlockedMeta(info, unlocked);
  }
  const metadata = await decryptUploadMetadata(known, keys.keys.metaKey);
  if (!metadata) throw new Error("The upload has no metadata");
  return { keys, metadata };
}

/** Opens a note and uses up one of its views. */
export async function readNoteBlocks(
  link: ShareLink,
  info: NoteInfo,
  password: string,
): Promise<ReadBlock[]> {
  const note = await openNote({
    api: apiFor(link.server),
    id: link.id,
    info,
    secret: link.secret,
    password,
    argon2id: nativeArgon2id,
  });
  if (!note) throw new AppError("wrongPassword");
  return note.blocks;
}

/** What the S3 backend answers in place of the file. */
const presignedSchema = z.object({ url: z.string().url(), size: z.number() });

async function fetchToDisk(
  url: string,
  target: File,
  headers: Record<string, string>,
  onProgress: (bytes: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const task = File.createDownloadTask(url, target, {
    headers,
    signal,
    onProgress: ({ bytesWritten }) => onProgress(bytesWritten),
  });
  try {
    await task.downloadAsync();
  } catch (err) {
    if (signal.aborted) throw new CancelledError();
    throw err;
  }
}

/**
 * Downloads an upload and decrypts it into the cache. The system fetches the ciphertext to disk,
 * which goes on while the app is in the background and needs no memory, then it is decrypted
 * from there. A file only gets its name once every check of the stream has passed. Several files
 * come as a zip, which is unpacked right away.
 */
export async function receiveFile(
  link: ShareLink,
  info: UploadInfo,
  opened: OpenedFile,
  events: { onProgress: (loaded: number, total: number) => void; onDecrypting: () => void },
  signal: AbortSignal,
): Promise<Received> {
  const folder: Directory = newDownloadFolder();
  try {
    const sealed = new File(folder, "sealed");
    const progress = (bytes: number) => events.onProgress(Math.min(bytes, info.size), info.size);
    const path = apiFor(link.server).url(`/api/download/${encodeURIComponent(link.id)}`);
    await fetchToDisk(path, sealed, { "X-Auth-Token": opened.keys.authToken }, progress, signal);
    if (sealed.size !== info.size && sealed.size < 64 * 1024) {
      // Not the ciphertext, so the S3 backend named the place it lies at.
      const { url } = presignedSchema.parse(JSON.parse(await sealed.text()));
      sealed.delete();
      await fetchToDisk(url, sealed, {}, progress, signal);
    }

    events.onDecrypting();
    const { metadata, keys } = opened;
    const plain = decryptedStream(streamFile(sealed), metadata, keys.keys.fileKey);
    const partial = new File(folder, "partial");
    await writeStream(abortable(plain, signal), partial, () => {});
    sealed.delete();
    if (metadata.type === "single") {
      return await keepFile(folder, partial, sanitizeFilename(metadata.name));
    }
    const announced = { files: metadata.files.length, bytes: metadata.totalSize };
    try {
      return await keepUnzipped(folder, partial, announced, signal);
    } catch (err) {
      if (signal.aborted) throw err;
      // Whatever the app cannot unpack is still worth having.
      return await keepFile(folder, partial, zipName(new Date()));
    }
  } catch (err) {
    folder.delete();
    throw err;
  }
}
