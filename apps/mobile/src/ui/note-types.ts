/** How the blocks of a note look and what they are called. */
import { useTranslation } from "react-i18next";
import type { NoteBlock, NoteBlockType } from "@skysend/note-format";
import { icons, type IconName } from "./index";

export const TYPES = [
  { type: "text", icon: icons.text },
  { type: "password", icon: icons.key },
  { type: "code", icon: icons.code },
  { type: "sshkey", icon: icons.terminal },
] as const satisfies ReadonlyArray<{ type: NoteBlockType; icon: IconName }>;

/** The sheet a block is edited in. Text needs none. */
export const SHEETS = {
  password: "/note-fields",
  code: "/note-code",
  sshkey: "/note-key",
} as const;

export const iconOf = (type: NoteBlockType) => TYPES.find((known) => known.type === type)!.icon;

export function useBlockText() {
  const { t } = useTranslation();
  const typeOf = (block: NoteBlock) => t(`note.types.${block.type}`);
  /** The title of a block, or the first words of a text. */
  const titleOf = (block: NoteBlock) => {
    const title = block.type === "code" ? block.title : block.label;
    const start = block.type === "text" ? block.text.trim().split("\n")[0]!.slice(0, 60) : "";
    return title || start || typeOf(block);
  };
  return { typeOf, titleOf };
}
