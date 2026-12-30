import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import type { ServerConfig } from "@skysend/transfer";
import PickFiles, { type Picked } from "../../modules/pick-files";
import { useServer } from "@/lib/config";
import { record } from "@/lib/diagnostics";
import { folderName } from "@/lib/names";
import { addPicked, pickedFiles } from "@/lib/outgoing";
import {
  arriving,
  CameraDeniedError,
  leave,
  takeOver,
  takePhoto,
  type Source,
} from "@/lib/picking";
import { failureOf, noted, problemText } from "@/lib/problems";
import { icons, type IconName } from "./index";

export const SOURCES = [
  { source: "photos", icon: icons.photo },
  { source: "camera", icon: icons.camera },
  { source: "files", icon: icons.file },
  { source: "folder", icon: icons.folder },
] as const satisfies ReadonlyArray<{ source: Source; icon: IconName }>;

/** Asks a question and waits for the answer. */
const ask = <T extends string>(
  title: string,
  text: string,
  answers: ReadonlyArray<{ id: T; text: string; style?: "cancel" }>,
) =>
  new Promise<T>((resolve) => {
    Alert.alert(
      title,
      text,
      answers.map(({ id, ...button }) => ({ ...button, onPress: () => resolve(id) })),
    );
  });

/** Asks for files from one of the sources and puts them into the selection. */
export function useAddFiles() {
  const { t } = useTranslation();
  const { config } = useServer();

  /** Nothing beyond the limit of the server gets into the selection. Null to choose again. */
  const withinLimit = async (
    picked: Picked,
    most: number,
    before: number,
    name: string,
  ): Promise<Picked | null | "nothing"> => {
    const room = most - before;
    const count = picked.items.length;
    if (!picked.more && count <= room) return picked;
    const limit = t("problem.tooMany", { count: most });
    const already = before > 0 ? [t("send.already", { count: before })] : [];
    const title = before > 0 ? t("send.roomLeft", { count: room }) : t("send.tooMany");
    const cancel = { id: "cancel", text: t("common.cancel"), style: "cancel" } as const;
    if (picked.more) {
      // Half a folder helps nobody, and which half would be a surprise.
      const text = [t("send.tooManyInFolder", { name }), ...already, limit].join(" ");
      const again = { id: "again", text: t("send.otherFolder") } as const;
      return (await ask(title, text, [cancel, again])) === "again" ? null : "nothing";
    }
    const text = [t("send.chosen", { count }), ...already, limit].join(" ");
    const answer = await ask(title, text, [
      cancel,
      { id: "again", text: t("send.chooseAgain") },
      { id: "some", text: t("send.takeSome", { count: room }) },
    ]);
    leave({ ...picked, items: picked.items.slice(answer === "some" ? room : 0) });
    if (answer === "some") return { ...picked, items: picked.items.slice(0, room) };
    return answer === "again" ? null : "nothing";
  };

  const choose = async (source: Exclude<Source, "camera">, most: number): Promise<boolean> => {
    while (true) {
      const before = pickedFiles.get().length;
      const room = most - before;
      const picked = await noted(`pick-${source}`, () =>
        PickFiles.pick(source, Number.isFinite(room) ? room : 0),
      );
      if (!picked) return false;
      const name = folderName(picked.folder ?? "") ?? t("send.folder");
      if (source === "folder" && !picked.more && picked.items.length === 0) {
        Alert.alert(t("send.folderEmpty", { name }));
        return false;
      }
      const fitting = await withinLimit(picked, most, before, name);
      if (fitting === "nothing") return false;
      if (fitting) {
        void takeOver(fitting, name).then((errors) => {
          if (errors.length === 0) return;
          record({
            event: "action",
            action: `pick-${source}`,
            result: "failed",
            ...failureOf(errors[0]),
          });
          Alert.alert(t("transfer.failed"), t("send.notTaken", { count: errors.length }));
        });
        return true;
      }
    }
  };

  /** True when there is something to see on the page of the selection. */
  return async (source: Source): Promise<boolean> => {
    const most = limitOf(config);
    // The page of the selection says why nothing more can come in.
    if (arriving.get() || pickedFiles.get().length >= most) return true;
    try {
      if (source !== "camera") return await choose(source, most);
      const photo = await noted("pick-camera", takePhoto);
      if (photo) addPicked([photo]);
      return photo !== null;
    } catch (err) {
      Alert.alert(
        t("transfer.failed"),
        err instanceof CameraDeniedError ? t("send.noCamera") : problemText(err),
      );
      return false;
    }
  };
}

/** Without the settings of the server only the server itself can refuse. */
const limitOf = (config: ServerConfig | null) => config?.fileMaxFilesPerUpload ?? Infinity;
