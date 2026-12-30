import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { NoteChoice, useChoose } from "@/ui/note-choice";
import { Sheet } from "@/ui/page";

/** Another block for a note that has something in it already. */
export default function NoteAdd() {
  const { t } = useTranslation();
  const router = useRouter();
  const choose = useChoose();
  return (
    <Sheet title={t("note.more")}>
      <NoteChoice
        onChoose={(choice) => {
          router.back();
          choose(choice, true);
        }}
      />
    </Sheet>
  );
}
