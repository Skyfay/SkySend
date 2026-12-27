import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { addPicked } from "@/lib/outgoing";
import { CameraDeniedError, pickFrom, type Source } from "@/lib/picking";
import { noted, problemText } from "@/lib/problems";
import { icons, type IconName } from "./index";

export const SOURCES = [
  { source: "photos", icon: icons.photo },
  { source: "camera", icon: icons.camera },
  { source: "files", icon: icons.folder },
] as const satisfies ReadonlyArray<{ source: Source; icon: IconName }>;

/** Asks for files from one of the sources and puts them into the selection. */
export function useAddFiles() {
  const { t } = useTranslation();
  /** True when something was added. */
  return async (source: Source): Promise<boolean> => {
    try {
      const files = await noted(`pick-${source}`, () => pickFrom(source));
      addPicked(files);
      return files.length > 0;
    } catch (err) {
      Alert.alert(
        t("transfer.failed"),
        err instanceof CameraDeniedError ? t("send.noCamera") : problemText(err),
      );
      return false;
    }
  };
}
