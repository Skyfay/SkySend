import { Stack, useRouter } from "expo-router";
import { useRef, type ComponentRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActionSheetIOS, Alert, Keyboard, Pressable, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { LinearTransition, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MAX_BLOCKS, type NoteBlockType } from "@skysend/note-format";
import type { DraftBlock } from "@web/note-editor";
import { useServer } from "@/lib/config";
import { formatBytes } from "@/lib/format";
import { measureNote, moveDraft } from "@/lib/notes";
import { addBlock, editDrafts, noteDrafts, removeBlock } from "@/lib/outgoing";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, styles, tap, Txt } from "@/ui";
import { headerButton } from "@/ui/headers";
import { OfflineNotice } from "@/ui/no-server";
import { CodeCard, KeyCard, PasswordCard, TextBlock, type BlockAction } from "@/ui/note-cards";
import { iconOf, TYPES, useBlockText } from "@/ui/note-types";
import { useSignIn } from "@/ui/sign-in";
import { GUTTER, isIOS, useColors } from "@/ui/theme";
import { DRAG_TOP, useBlockDrag, type BlockDrag } from "@/ui/use-block-drag";

/** The sheet a block is edited in. Text needs none. */
const SHEETS = { password: "/note-field", code: "/note-code", sshkey: "/note-key" } as const;

const act = (id: number) => (action: BlockAction) =>
  action === "remove"
    ? removeBlock(id)
    : editDrafts((drafts) => moveDraft(drafts, id, action === "up" ? -1 : 1));

/** The note while it is written, block by block. */
export default function Note() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { titleOf } = useBlockText();
  const { server, config } = useServer();
  const drafts = useStore(noteDrafts);
  const area = useRef<ComponentRef<typeof View>>(null);

  /** The menu of the system for one block. */
  const showMenu = (id: number) => {
    const index = drafts.findIndex((draft) => draft.id === id);
    const block = drafts[index];
    if (!block) return;
    const actions = [
      ...(index > 0 ? [{ action: "up", text: t("note.moveUp") } as const] : []),
      ...(index < drafts.length - 1 ? [{ action: "down", text: t("note.moveDown") } as const] : []),
      { action: "remove", text: t("common.delete") } as const,
    ];
    if (isIOS) {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: titleOf(block),
          options: [...actions.map(({ text }) => text), t("common.cancel")],
          destructiveButtonIndex: actions.length - 1,
          cancelButtonIndex: actions.length,
        },
        (at) => actions[at] && act(id)(actions[at].action),
      );
    } else {
      Alert.alert(
        titleOf(block),
        undefined,
        actions.map(({ action, text }) => ({ text, onPress: () => act(id)(action) })),
        { cancelable: true },
      );
    }
  };
  const drag = useBlockDrag(area, showMenu);

  const add = (type: NoteBlockType) => {
    tap();
    const block = addBlock(type);
    if (block === null || type === "text") return;
    Keyboard.dismiss();
    router.push({ pathname: SHEETS[type], params: { block, entry: 0 } });
  };

  const maxSize = config?.noteMaxSize ?? Infinity;
  const { blocks, bytes, tooLarge } = measureNote(drafts, maxSize);
  const signIn = useSignIn(server, config, config?.oidcProtectNotes ?? false);
  return (
    <View ref={area} style={{ flex: 1, backgroundColor: colors.page }} collapsable={false}>
      <Stack.Screen
        options={{
          title: t("common.note"),
          ...headerButton(
            colors,
            t("common.next"),
            () => {
              Keyboard.dismiss();
              router.push({ pathname: "/send-options", params: { kind: "note" } });
            },
            { disabled: blocks.length === 0 || tooLarge || !config || signIn.missing },
          ),
        }}
      />
      <KeyboardAwareScrollView
        // The bar with the blocks to add lies between the keyboard and the text.
        bottomOffset={BAR + 24}
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={[local.page, { paddingBottom: insets.bottom + BAR + 40 }]}
      >
        <OfflineNotice />
        {signIn.notice}
        {drafts.map((draft, index) =>
          draft.type === "text" ? (
            <TextBlock
              key={draft.id}
              block={draft}
              alone={drafts.length === 1}
              first={index === 0}
              last={index === drafts.length - 1}
              onAction={act(draft.id)}
              grip={
                drafts.length > 1 && (
                  <Draggable id={draft.id} drag={drag}>
                    <View style={styles.iconButton} importantForAccessibility="no-hide-descendants">
                      <Icon name={icons.grip} size={20} color={colors.muted} />
                    </View>
                  </Draggable>
                )
              }
            />
          ) : (
            <Draggable key={draft.id} id={draft.id} drag={drag}>
              <View>
                <BlockCard block={draft} onMenu={() => showMenu(draft.id)} />
              </View>
            </Draggable>
          ),
        )}
        {drafts.length === 0 && <Txt color="muted">{t("note.startHint")}</Txt>}
        {(tooLarge || bytes > maxSize / 2) && (
          <Hint danger={tooLarge}>
            {t(tooLarge ? "note.tooLarge" : "note.size", {
              size: formatBytes(bytes),
              max: formatBytes(maxSize),
            })}
          </Hint>
        )}
        {drafts.length > 1 && <Hint center>{t("note.dragHint")}</Hint>}
      </KeyboardAwareScrollView>
      {drafts.length < MAX_BLOCKS && (
        <KeyboardStickyView style={local.sticky} offset={{ closed: 0, opened: insets.bottom }}>
          <View style={{ paddingBottom: insets.bottom + 12, paddingHorizontal: GUTTER }}>
            <AddBar onAdd={add} />
          </View>
        </KeyboardStickyView>
      )}
      {drag.drag && <DragList drafts={drafts} drag={drag} />}
    </View>
  );
}

function BlockCard({
  block,
  onMenu,
}: {
  block: Exclude<DraftBlock, { type: "text" }>;
  onMenu: () => void;
}) {
  switch (block.type) {
    case "password":
      return <PasswordCard block={block} onMenu={onMenu} />;
    case "code":
      return <CodeCard block={block} onMenu={onMenu} />;
    case "sshkey":
      return <KeyCard block={block} onMenu={onMenu} />;
  }
}

/** Holds its content still until someone holds it, then it follows the finger. */
function Draggable({ id, drag, children }: { id: number; drag: BlockDrag; children: ReactNode }) {
  const pan = usePanGesture({
    activateAfterLongPress: 350,
    runOnJS: true,
    onActivate: ({ absoluteY }) => drag.start(id, absoluteY),
    onUpdate: ({ absoluteY }) => drag.follow(absoluteY),
    onDeactivate: ({ canceled }) => {
      if (!canceled) drag.drop();
    },
    onFinalize: () => drag.end(),
  });
  return <GestureDetector gesture={pan}>{children}</GestureDetector>;
}

/** All blocks as short rows, with a gap where the held one would land. */
function DragList({ drafts, drag }: { drafts: readonly DraftBlock[]; drag: BlockDrag }) {
  const { t } = useTranslation();
  const colors = useColors();
  const { drag: now, top } = drag;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: top.get() }] }));
  const held = drafts.find((draft) => draft.id === now?.id);
  if (!now || !held) return null;
  const rows = drafts.filter((draft) => draft !== held);
  rows.splice(now.to, 0, held);
  const height = now.rowHeight;
  return (
    <View style={[StyleSheet.absoluteFill, local.list, { backgroundColor: colors.page }]}>
      {rows.map((draft) => (
        <Animated.View
          key={draft.id}
          layout={LinearTransition.duration(140)}
          style={[local.slot, { height }]}
        >
          {draft === held ? (
            <View
              style={[local.gap, { backgroundColor: colors.soft, borderColor: colors.accentText }]}
            />
          ) : (
            <ShortRow block={draft} />
          )}
        </Animated.View>
      ))}
      <Hint center>{t("note.dropHint")}</Hint>
      <Animated.View style={[local.slot, local.lifted, { height }, lifted]}>
        <ShortRow block={held} held />
      </Animated.View>
    </View>
  );
}

function ShortRow({ block, held = false }: { block: DraftBlock; held?: boolean }) {
  const colors = useColors();
  const { titleOf, typeOf } = useBlockText();
  return (
    <View
      style={[
        local.short,
        { backgroundColor: held ? colors.raised : colors.card },
        held && local.shadow,
      ]}
    >
      <View style={[styles.badge, { backgroundColor: held ? colors.accent : colors.soft }]}>
        <Icon
          name={iconOf(block.type)}
          size={20}
          color={held ? colors.onAccent : colors.accentText}
        />
      </View>
      <View style={styles.grow}>
        <Txt lines={1}>{titleOf(block)}</Txt>
        <Txt kind="small" color="muted" lines={1}>
          {typeOf(block)}
        </Txt>
      </View>
      <Icon name={icons.grip} size={20} color={colors.muted} />
    </View>
  );
}

function AddBar({ onAdd }: { onAdd: (type: NoteBlockType) => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <View
      style={[
        local.bar,
        local.shadow,
        { backgroundColor: colors.raised, borderColor: colors.line },
      ]}
      accessibilityLabel={t("note.add")}
    >
      <View style={[local.plus, { backgroundColor: colors.accent }]}>
        <Icon name={icons.plus} size={20} color={colors.onAccent} />
      </View>
      {TYPES.map(({ type, icon }) => (
        <Pressable
          key={type}
          onPress={() => onAdd(type)}
          accessibilityRole="button"
          accessibilityLabel={`${t("note.add")}: ${t(`note.types.${type}`)}`}
          style={({ pressed }) => [local.type, pressed && styles.pressed]}
        >
          <Icon name={icon} size={20} color={colors.accentText} />
          <Txt kind="small" lines={1} style={local.strong}>
            {type === "sshkey" ? "SSH" : t(`note.types.${type}`)}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** The height of the bar. */
const BAR = 60;

const local = StyleSheet.create({
  page: { paddingHorizontal: GUTTER, paddingTop: 8, gap: 16 },
  sticky: { position: "absolute", left: 0, right: 0, bottom: 0 },
  bar: {
    height: BAR,
    borderRadius: BAR / 2,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
  },
  plus: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  type: { flex: 1, height: BAR, alignItems: "center", justifyContent: "center", gap: 2 },
  strong: { fontWeight: "600" },
  shadow: {
    elevation: 6,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  list: { paddingTop: DRAG_TOP, paddingHorizontal: GUTTER },
  slot: { paddingVertical: 5 },
  gap: {
    flex: 1,
    borderRadius: 24,
    borderCurve: "continuous",
    borderWidth: 2,
    borderStyle: "dashed",
  },
  lifted: { position: "absolute", left: GUTTER + 4, right: GUTTER - 4, top: 0 },
  short: {
    flex: 1,
    borderRadius: 24,
    borderCurve: "continuous",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    overflow: isIOS ? "visible" : "hidden",
  },
});
