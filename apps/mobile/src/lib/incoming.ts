/** Files and texts that other apps send to SkySend through the share menu of the system. */
import { applicationId } from "expo-application";
import { Directory, File, Paths } from "expo-file-system";
import {
  clearSharedPayloads,
  getResolvedSharedPayloadsAsync,
  getSharedPayloads,
  type SharePayload,
} from "expo-sharing";
import { Alert, Platform } from "react-native";
import i18n from "@/i18n";
import { pickedFile, SHARED_FOLDER, type PickedFile } from "./files";
import { isForeign, isImage, isMedia } from "./names";
import { isBlank } from "./notes";
import { noted } from "./problems";
import { addBlock, addPicked, editDrafts, noteDrafts } from "./outgoing";
import { createStore } from "./store";

const isText = ({ shareType }: SharePayload) => shareType === "text" || shareType === "url";

/** The page that shows what was shared last, until someone was led there. */
export const sharedPage = createStore<"/files" | "/note" | null>(null);

let taking = false;

/** Takes over what was shared. Nothing is sent before someone does it on its page. */
export async function takeShared(): Promise<void> {
  if (taking) return;
  const shared = getSharedPayloads();
  if (shared.length === 0) return;
  taking = true;
  try {
    const files = shared.filter((payload) => !isText(payload));
    // A text next to files is only what the other app says about them. An address is never
    // resolved, that would open it.
    if (files.length === 0) {
      takeText(shared.map(({ value }) => value).join("\n"));
      return;
    }
    // On Android another app could name a file of this app, which only this app can read.
    if (Platform.OS === "android" && !files.every(({ value }) => isForeign(value, applicationId))) {
      throw new Error("Not a file of another app");
    }
    const taken = await noted("take-shared", takeFiles);
    addPicked(taken);
    if (taken.length < files.length) complain();
    if (taken.length > 0) sharedPage.set("/files");
  } catch {
    complain();
  } finally {
    // Also deletes the copies nobody took.
    clearSharedPayloads();
    taking = false;
  }
}

const complain = () => Alert.alert(i18n.t("transfer.failed"), i18n.t("send.notShared"));

/** Moves the copies to where the ones of the pickers lie, so they are deleted like them. */
async function takeFiles(): Promise<PickedFile[]> {
  const taken: PickedFile[] = [];
  const at = Date.now();
  for (const [i, payload] of (await getResolvedSharedPayloadsAsync()).entries()) {
    if (isText(payload) || !payload.contentUri) continue;
    // Android writes "file:/data".
    const copy = new File(payload.contentUri.replace(/^file:\/(?!\/)/, "file:///"));
    if (!copy.exists) continue;
    const name = payload.originalName ?? copy.name;
    const folder = new Directory(Paths.cache, SHARED_FOLDER, `${at}-${i}`);
    folder.create({ intermediates: true, idempotent: true });
    const target = new File(folder, copy.name);
    await copy.move(target);
    taken.push(pickedFile(target.uri, name, { image: isImage(name), photo: isMedia(name) }));
  }
  return taken;
}

/** Starts a note with the text, or goes on with the one that is there. */
function takeText(text: string): void {
  if (!text.trim()) return;
  sharedPage.set("/note");
  const id = noteDrafts.get().find(isBlank)?.id ?? addBlock("text");
  editDrafts((drafts) =>
    drafts.map((draft) => (draft.id === id && draft.type === "text" ? { ...draft, text } : draft)),
  );
}
