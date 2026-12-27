import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { MAX_BLOCKS, type NoteBlockType } from "@skysend/note-format";
import { useServer } from "@/lib/config";
import { formatBytes } from "@/lib/format";
import { isBlank, measureNote } from "@/lib/notes";
import { addBlock, editDrafts, noteDrafts } from "@/lib/outgoing";
import { useNoteQuota } from "@/lib/quota";
import { useStore } from "@/lib/store";
import {
  Hint,
  Icon,
  icons,
  Notice,
  Pill,
  Rows,
  SectionTitle,
  styles,
  tap,
  TextButton,
  Txt,
} from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { BlockCard } from "@/ui/note-cards";
import { NoteOrder } from "@/ui/note-order";
import { SHEETS, TYPES } from "@/ui/note-types";
import { Page } from "@/ui/page";
import { useSignIn } from "@/ui/sign-in";
import { GUTTER, useColors } from "@/ui/theme";

/** The note while it is written, block by block. */
export default function Note() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config } = useServer();
  const drafts = useStore(noteDrafts);
  const [wantsOrder, setWantsOrder] = useState(false);
  // One block has no order, also after the others were deleted.
  const ordering = wantsOrder && drafts.length > 1;
  /** Nothing is there yet but the empty text, so the page shows everything a note can hold. */
  const fresh = drafts.length === 0 || (drafts.length === 1 && isBlank(drafts[0]!));

  const add = (type: NoteBlockType) => {
    tap();
    // The empty text of the start gives way to what was chosen in its place.
    if (fresh) editDrafts(() => []);
    const block = addBlock(type);
    if (block === null || type === "text") return;
    Keyboard.dismiss();
    router.push({ pathname: SHEETS[type], params: { block } });
  };

  const maxSize = config?.noteMaxSize ?? Infinity;
  const { blocks, bytes, tooLarge, stored } = measureNote(drafts, maxSize);
  const quota = useNoteQuota(server, config);
  const overQuota = quota !== null && stored > quota.remaining;
  const signIn = useSignIn(server, config, config?.oidcProtectNotes ?? false);
  if (ordering) {
    return (
      <Page
        close
        title={t("note.order")}
        right={<Pill title={t("common.done")} onPress={() => setWantsOrder(false)} />}
      >
        <NoteOrder />
      </Page>
    );
  }
  return (
    <Page
      close
      title={t("common.note")}
      right={
        <Pill
          title={t("common.next")}
          disabled={blocks.length === 0 || tooLarge || overQuota || !config || signIn.missing}
          onPress={() => {
            Keyboard.dismiss();
            router.push({ pathname: "/send-options", params: { kind: "note" } });
          }}
        />
      }
    >
      <OfflineNotice />
      {signIn.notice}
      {overQuota && (
        <Notice>{t("quota.doesNotFit", { remaining: formatBytes(quota.remaining) })}</Notice>
      )}
      {fresh && <SectionTitle>{t("note.what")}</SectionTitle>}
      {drafts.map((draft) => (
        <BlockCard
          key={draft.id}
          block={draft}
          // At the start the keyboard would cover what else a note can hold.
          focus={!fresh}
          onOrder={drafts.length > 1 ? () => setWantsOrder(true) : undefined}
        />
      ))}
      {fresh ? (
        <>
          <Rows>
            {TYPES.filter(({ type }) => type !== "text" || drafts.length === 0).map(({ type }) => (
              <KindRow key={type} type={type} onPress={() => add(type)} />
            ))}
          </Rows>
          <Hint>{t("note.startHint")}</Hint>
        </>
      ) : (
        drafts.length < MAX_BLOCKS && <AddMenu onAdd={add} />
      )}
      {(tooLarge || bytes > maxSize / 2) && (
        <Hint danger={tooLarge}>
          {t(tooLarge ? "note.tooLarge" : "note.size", {
            size: formatBytes(bytes),
            max: formatBytes(maxSize),
          })}
        </Hint>
      )}
      {drafts.length > 1 && (
        <TextButton
          color="muted"
          icon={icons.choose}
          title={t("note.order")}
          onPress={() => {
            Keyboard.dismiss();
            setWantsOrder(true);
          }}
        />
      )}
    </Page>
  );
}

/** One of the kinds of blocks, with what it is for. */
function KindRow({ type, onPress }: { type: NoteBlockType; onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: colors.control }}
      style={({ pressed }) => [local.kind, pressed && { backgroundColor: colors.control }]}
    >
      <Icon
        name={TYPES.find((known) => known.type === type)!.icon}
        size={24}
        color={colors.accentText}
      />
      <View style={styles.grow}>
        <Txt kind="headline">{t(`note.types.${type}`)}</Txt>
        <Txt kind="label" color="muted">
          {t(`note.about.${type}`)}
        </Txt>
      </View>
      <Icon name={icons.plus} size={20} color={colors.muted} />
    </Pressable>
  );
}

/** The menu of the system with the kinds of blocks, once something is there. */
function AddMenu({ onAdd }: { onAdd: (type: NoteBlockType) => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  // The menu is as wide as what it holds, so the button says how wide it is.
  const width = useWindowDimensions().width - 2 * GUTTER;
  return (
    <MenuView
      actions={TYPES.map(({ type }) => ({ id: type, title: t(`note.types.${type}`) }))}
      onPressAction={({ nativeEvent: { event } }) => onAdd(event as NoteBlockType)}
    >
      <View
        accessible
        accessibilityRole="button"
        style={[local.add, { width, borderColor: colors.muted }]}
      >
        <Icon name={icons.plus} size={20} color={colors.accentText} />
        <Txt kind="headline" color="accentText">
          {t("note.more")}
        </Txt>
      </View>
    </MenuView>
  );
}

const local = StyleSheet.create({
  kind: {
    minHeight: 72,
    paddingLeft: 16,
    paddingRight: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  add: {
    minHeight: 56,
    borderRadius: 24,
    borderCurve: "continuous",
    borderWidth: 1.5,
    borderStyle: "dashed",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
});
