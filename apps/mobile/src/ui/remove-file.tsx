import { useTranslation } from "react-i18next";
import type { PickedFile } from "@/lib/files";
import { removePicked } from "@/lib/outgoing";
import { icons, RoundButton } from "./index";

/** Takes a file out of the selection, or a folder with everything in it. */
export function RemoveFile({
  file,
  ground = "onPicture",
}: {
  file: PickedFile | { name: string; files: readonly PickedFile[] };
  /** The tile of a file is a picture, unless it says otherwise. */
  ground?: "onPicture" | "control";
}) {
  const { t } = useTranslation();
  return (
    <RoundButton
      size={30}
      ground={ground}
      icon={icons.remove}
      label={t("send.remove", { name: file.name })}
      onPress={() => removePicked("files" in file ? file.files : [file])}
    />
  );
}
