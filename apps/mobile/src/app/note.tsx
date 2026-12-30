import { useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Keyboard, Pressable, StyleSheet, View } from "react-native";
import { MAX_BLOCKS } from "@skysend/note-format";
import { useServer } from "@/lib/config";
import { formatBytes } from "@/lib/format";
import { isFresh, measureNote } from "@/lib/notes";
import { addBlock, noteDrafts, removedBlock } from "@/lib/outgoing";
import { useNoteQuota } from "@/lib/quota";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, Notice, Pill, styles, Txt } from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { BlockCard } from "@/ui/note-cards";
import { NoteChoice, useChoose } from "@/ui/note-choice";
import { forgetFocus } from "@/ui/note-focus";
import { NoteFloats } from "@/ui/note-floats";
import { NoteOrder, ORDER_ROW } from "@/ui/note-order";
import { CONTENT_GAP, CONTENT_TOP, Page } from "@/ui/page";
import { useSignIn } from "@/ui/sign-in";
import { useColors } from "@/ui/theme";
import { useBlockDrag } from "@/ui/use-block-drag";
import { useScroller } from "@/ui/use-scroller";

/** The note while it is written, block by block. */
export default function Note() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config } = useServer();
  const drafts = useStore(noteDrafts);
  const choose = useChoose();
  const { scroller, drag, cardDrag, space, sorting, sort, ordering, measureCard } = useOrdering();
  const fresh = isFresh(drafts);
  useEffect(() => {
    if (noteDrafts.get().length === 0) addBlock();
    return () => {
      // What was deleted only waits as long as its page is there.
      removedBlock.set(null);
      forgetFocus();
    };
  }, []);

  const maxSize = config?.noteMaxSize ?? Infinity;
  const { blocks, bytes, tooLarge, stored } = measureNote(drafts, maxSize);
  const quota = useNoteQuota(server, config);
  const overQuota = quota !== null && stored > quota.remaining;
  const signIn = useSignIn(server, config, config?.oidcProtectNotes ?? false);
  const next = () => {
    Keyboard.dismiss();
    removedBlock.set(null);
    router.push({ pathname: "/send-options", params: { kind: "note" } });
  };
  return (
    <View style={styles.grow}>
      <Page
        close
        scroller={scroller}
        title={t(sorting ? "note.order" : "common.note")}
        onClose={sorting ? () => sort(false) : undefined}
        right={
          sorting ? (
            <Pill title={t("common.done")} onPress={() => sort(false)} />
          ) : (
            <Pill
              title={t("common.next")}
              disabled={blocks.length === 0 || tooLarge || overQuota || !config || signIn.missing}
              onPress={next}
            />
          )
        }
      >
        {!ordering && (
          <>
            <OfflineNotice />
            {signIn.notice}
            {overQuota && (
              <Notice>{t("quota.doesNotFit", { remaining: formatBytes(quota.remaining) })}</Notice>
            )}
          </>
        )}
        {/* The cards stay while the short rows show, since the finger may still be on one. */}
        <View
          collapsable={false}
          style={[local.cards, ordering && local.away]}
          accessibilityElementsHidden={ordering}
          importantForAccessibility={ordering ? "no-hide-descendants" : "auto"}
        >
          {drafts.map((draft) => (
            <View
              key={draft.id}
              collapsable={false}
              onLayout={({ nativeEvent }) => measureCard(draft.id, nativeEvent.layout.height)}
            >
              <BlockCard
                block={draft}
                fresh={fresh}
                drag={cardDrag}
                onOrder={drafts.length > 1 ? () => sort(true) : undefined}
              />
            </View>
          ))}
        </View>
        {ordering && (
          <View style={{ paddingTop: space.above, paddingBottom: space.below }}>
            <NoteOrder drag={drag} />
            {sorting && <Hint>{t("note.orderHint")}</Hint>}
          </View>
        )}
        {!ordering && fresh && <NoteChoice onChoose={choose} />}
        {!ordering && !fresh && drafts.length < MAX_BLOCKS && (
          <AddButton
            onPress={() => {
              Keyboard.dismiss();
              router.push("/note-add");
            }}
          />
        )}
        {!ordering && (tooLarge || bytes > maxSize / 2) && (
          <Hint danger={tooLarge}>
            {t(tooLarge ? "note.tooLarge" : "note.size", {
              size: formatBytes(bytes),
              max: formatBytes(maxSize),
            })}
          </Hint>
        )}
      </Page>
      <NoteFloats />
    </View>
  );
}

const NO_SPACE = { above: 0, below: 0 };

/**
 * The order of the blocks, in two ways: as long as a card is held, or on a page of its own from
 * the menu. Both show the same short rows. For a held card they lie so that its row is under the
 * finger, and when it lets go the card is.
 */
function useOrdering() {
  const drafts = useStore(noteDrafts);
  const scroller = useScroller();
  const [wantsSort, setWantsSort] = useState(false);
  // One block has no order, also after the others were deleted.
  const sorting = wantsSort && drafts.length > 1;
  const [space, setSpace] = useState(NO_SPACE);
  const heights = useRef(new Map<number, number>());
  const held = useRef<{ id: number; finger: number; scrollTo: number } | null>(null);
  const drag = useBlockDrag(ORDER_ROW, scroller);
  const holding = drag.drag !== null && !sorting;

  /** Where a card starts within the page. */
  const topOf = (id: number) => {
    let y = CONTENT_TOP;
    for (const draft of noteDrafts.get()) {
      if (draft.id === id) break;
      y += (heights.current.get(draft.id) ?? 0) + CONTENT_GAP;
    }
    return y;
  };

  const cardDrag = {
    ...drag,
    start(id: number, finger: number) {
      const all = noteDrafts.get();
      const from = all.findIndex((draft) => draft.id === id);
      const row = CONTENT_TOP + (from + 0.5) * ORDER_ROW;
      const away = finger - scroller.top - row;
      const scrollTo = Math.max(0, -away);
      const above = Math.max(0, away);
      const rows = CONTENT_TOP + above + all.length * ORDER_ROW;
      // A page can only scroll as far as it is long.
      setSpace({ above, below: Math.max(0, scrollTo + scroller.height - rows) });
      held.current = { id, finger, scrollTo };
      Keyboard.dismiss();
      removedBlock.set(null);
      drag.start(id, finger);
    },
    follow(finger: number) {
      if (held.current) held.current.finger = finger;
      drag.follow(finger);
    },
  };

  useLayoutEffect(() => {
    const now = held.current;
    if (!now) return;
    if (holding) {
      scroller.to(now.scrollTo);
      drag.scrolledTo(now.scrollTo);
      return;
    }
    held.current = null;
    // The middle of the head of the card, which must not end up behind the head of the page.
    const top = topOf(now.id);
    scroller.to(Math.min(top + 32 - (now.finger - scroller.top), top - CONTENT_TOP));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a card is taken or dropped
  }, [holding]);

  // A key is not typed, so no keyboard brings its card into view.
  const count = useRef(drafts.length);
  useEffect(() => {
    const more = drafts.length > count.current;
    count.current = drafts.length;
    const added = drafts.at(-1);
    if (!more || added?.type !== "sshkey") return;
    const timer = setTimeout(
      () => scroller.to(Math.min(scroller.last, topOf(added.id) - CONTENT_TOP), true),
      150,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the number changes
  }, [drafts.length]);

  const sort = (on: boolean) => {
    Keyboard.dismiss();
    removedBlock.set(null);
    setSpace(NO_SPACE);
    setWantsSort(on);
    scroller.to(0);
  };
  useEffect(() => {
    if (!sorting) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setWantsSort(false);
      return true;
    });
    return () => back.remove();
  }, [sorting]);

  return {
    scroller,
    drag,
    cardDrag,
    space,
    sorting,
    sort,
    ordering: sorting || holding,
    measureCard: (id: number, height: number) => void heights.current.set(id, height),
  };
}

function AddButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [local.add, { borderColor: colors.muted }, pressed && styles.pressed]}
    >
      <Icon name={icons.plus} size={20} color={colors.accentText} />
      <Txt kind="headline" color="accentText">
        {t("note.more")}
      </Txt>
    </Pressable>
  );
}

const local = StyleSheet.create({
  cards: { gap: CONTENT_GAP },
  away: { position: "absolute", left: 0, right: 0, height: 0, overflow: "hidden", opacity: 0 },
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
