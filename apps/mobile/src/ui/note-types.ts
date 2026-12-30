/** How the blocks of a note look and what they are called. */
import { useTranslation } from "react-i18next";
import type { NoteBlock, NoteBlockType } from "@skysend/note-format";
import type { Choice } from "@/lib/note-templates";
import type { NewBlock } from "@/lib/notes";
import { icons, type IconName } from "./index";

export const TYPES = [
  "text",
  "password",
  "code",
  "sshkey",
] as const satisfies readonly NoteBlockType[];

type Hue = "green" | "amber" | "blue" | "violet" | "coral";

const LOOKS: Record<Choice, { icon: IconName; hue: Hue }> = {
  text: { icon: icons.text, hue: "green" },
  password: { icon: icons.key, hue: "amber" },
  code: { icon: icons.code, hue: "coral" },
  sshkey: { icon: icons.terminal, hue: "violet" },
  credentials: { icon: icons.login, hue: "amber" },
  wifi: { icon: icons.wifi, hue: "blue" },
  apiKey: { icon: icons.braces, hue: "violet" },
  bank: { icon: icons.bank, hue: "green" },
  door: { icon: icons.door, hue: "coral" },
};

export const lookOf = (choice: Choice) => LOOKS[choice];

/** What a block was started as. A received one never says, so it is one of the four kinds. */
export const choiceOf = (block: NewBlock): Choice =>
  (block.type === "password" && block.template) || block.type;

export const customTitle = (block: NewBlock): string =>
  (block.type === "code" ? block.title : block.label) ?? "";

export function useBlockText() {
  const { t } = useTranslation();
  const typeOf = (block: NoteBlock) => t(`note.types.${block.type}`);
  const nameOf = (choice: Choice) =>
    t(
      (TYPES as readonly string[]).includes(choice)
        ? `note.types.${choice}`
        : `note.templates.${choice}`,
    );
  /** The title of a block, or what it is. */
  const headOf = (block: NewBlock) => customTitle(block) || nameOf(choiceOf(block));
  /** The same, but a text goes by its first words. */
  const titleOf = (block: NewBlock) => {
    const start = block.type === "text" ? block.text.trim().split("\n")[0]!.slice(0, 60) : "";
    return customTitle(block) || start || headOf(block);
  };
  return { typeOf, nameOf, headOf, titleOf };
}
