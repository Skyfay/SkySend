/** What can go into a note: the four kinds of blocks, and templates with their fields named. */
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { newBlock, TEMPLATE_KEYS, type Choice } from "@/lib/note-templates";
import { isFresh } from "@/lib/notes";
import { addBlock, noteDrafts } from "@/lib/outgoing";
import { styles, tap, Txt } from "./index";
import { focusField } from "./note-focus";
import { KindSign } from "./note-parts";
import { TYPES, useBlockText } from "./note-types";
import { useColors } from "./theme";

/** From here on the letters are so large that a name needs the whole line. */
const LARGE = 1.3;

/** Puts what was chosen into the note, with the keyboard in its first field. */
export function useChoose() {
  const { t } = useTranslation();
  return (choice: Choice, afterSheet = false) => {
    const drafts = noteDrafts.get();
    const empty = isFresh(drafts) ? drafts[0] : undefined;
    // The empty text of the start is what was chosen, or gives way to it.
    if (empty && choice === "text") {
      focusField(empty.id, 0, afterSheet);
      return;
    }
    if (empty) noteDrafts.set([]);
    const id = addBlock(newBlock(choice, t));
    // Most people make a key here, and the keyboard would cover the button for it.
    if (id !== null && choice !== "sshkey") focusField(id, 0, afterSheet);
  };
}

export function NoteChoice({ onChoose }: { onChoose: (choice: Choice) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Group title={t("note.blocks")} choices={TYPES} onChoose={onChoose} />
      <Group title={t("note.templatesTitle")} choices={TEMPLATE_KEYS} onChoose={onChoose} />
    </>
  );
}

function Group({
  title,
  choices,
  onChoose,
}: {
  title: string;
  choices: readonly Choice[];
  onChoose: (choice: Choice) => void;
}) {
  const { nameOf } = useBlockText();
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  return (
    <View style={local.group}>
      <Txt kind="label" color="muted" heading style={local.title}>
        {title}
      </Txt>
      <View style={local.tiles}>
        {choices.map((choice, i) => (
          <Pressable
            key={choice}
            onPress={() => {
              tap();
              onChoose(choice);
            }}
            accessibilityRole="button"
            style={({ pressed }) => [
              local.tile,
              { backgroundColor: colors.card },
              // The first of an odd number has a line for itself.
              (fontScale > LARGE || (i === 0 && choices.length % 2 === 1)) && local.wide,
              pressed && styles.pressed,
            ]}
          >
            <KindSign choice={choice} />
            <Txt kind="headline" lines={2} style={local.name}>
              {nameOf(choice)}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  group: { gap: 10 },
  title: { fontWeight: "600", paddingHorizontal: 4 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: {
    // Two of them fill a line, however wide it is.
    flexBasis: "40%",
    flexGrow: 1,
    minHeight: 68,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  wide: { flexBasis: "100%" },
  name: { flex: 1, fontSize: 16, lineHeight: 20 },
});
