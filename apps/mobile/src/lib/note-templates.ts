/** What a new block starts with: one of the four kinds, or a template of a few named fields. */
import type { NoteBlockType } from "@skysend/note-format";
import { emptyBlock } from "@web/note-editor";
import type { DraftEntry, NewBlock } from "./notes";

type Translate = (key: string) => string;

interface Field {
  /** Its text is under `note.names`. */
  name: string;
  /** Shown as dots, also for whoever opens the note. */
  secret?: boolean;
  /** Stands in the empty field. Needs no translation. */
  example?: string;
}

const IBAN = "CH93 0076 2011 6238 5295 7";

/** The names a field can take with a tap. */
export const FIELD_NAMES: readonly Field[] = [
  { name: "username", example: "lena" },
  { name: "email", example: "lena@example.com" },
  { name: "password", secret: true },
  { name: "pin", secret: true },
  { name: "website", example: "example.com" },
  { name: "network" },
  { name: "address" },
  { name: "iban", example: IBAN },
];

/** The first three are the ones the web app has for file requests, with the same names. */
const TEMPLATES = {
  credentials: [
    { name: "address", example: "example.com" },
    { name: "username", example: "lena" },
    { name: "password", secret: true },
  ],
  wifi: [{ name: "network" }, { name: "password", secret: true }],
  apiKey: [{ name: "service" }, { name: "key", secret: true }, { name: "expires" }],
  bank: [{ name: "iban", example: IBAN }, { name: "owner" }],
  door: [{ name: "address" }, { name: "code", secret: true }],
} satisfies Record<string, Field[]>;

export type TemplateKey = keyof typeof TEMPLATES;
export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[];

/** Everything someone can put into a note. */
export type Choice = NoteBlockType | TemplateKey;

const isTemplate = (choice: Choice): choice is TemplateKey => choice in TEMPLATES;

export function entryOf({ name, secret, example }: Field, t: Translate): DraftEntry {
  return {
    label: t(`note.names.${name}`),
    value: "",
    ...(secret ? {} : { secret: false }),
    ...(example ? { example } : {}),
  };
}

export function newBlock(choice: Choice, t: Translate): NewBlock {
  if (isTemplate(choice)) {
    return {
      type: "password",
      template: choice,
      label: t(`note.templates.${choice}`),
      entries: TEMPLATES[choice].map((field) => entryOf(field, t)),
    };
  }
  // A password has its name from the start, like the fields of a template.
  if (choice === "password") {
    return { type: choice, entries: [entryOf({ name: "password", secret: true }, t)] };
  }
  return emptyBlock(choice);
}

/** Another field for a block: a user name, a website once there is one, then one without a name. */
export function nextEntry(entries: readonly DraftEntry[], t: Translate): DraftEntry {
  const free = ["username", "website"]
    .flatMap((name) => FIELD_NAMES.filter((field) => field.name === name))
    .map((field) => entryOf(field, t))
    .find(({ label }) => !entries.some((entry) => entry.label === label));
  return free ?? { label: "", value: "", secret: false };
}
