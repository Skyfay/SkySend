import { MenuView } from "@expo/ui/community/menu";
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { downloadRows, type DownloadRow } from "@/lib/download-rows";
import { formatBytes } from "@/lib/format";
import { isImage } from "@/lib/names";
import { received, type Received, type ReceivedFile } from "@/lib/received";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, styles, tap, Txt, type IconName } from "@/ui";
import { headerButton } from "@/ui/headers";
import { fitPhotos, useDeleting, useSaving } from "@/ui/received";
import { GUTTER, isIOS, useColors } from "@/ui/theme";
import { grid, Thumb } from "@/ui/thumb";

/** Everything that was downloaded, by link, with the ways to pass on or delete several at once. */
export default function Downloads() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const items = useStore(received);
  const { busy, save, preview, share } = useSaving();
  const askToDelete = useDeleting();
  /** The chosen files, null while a tap opens a file. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const files = items.flatMap((item) => item.files);
  const picked = chosen ? files.filter(({ id }) => chosen.has(id)) : [];

  const toggle = (ids: readonly string[]) => {
    tap();
    setChosen((old) => {
      const next = new Set(old);
      const all = ids.every((id) => next.has(id));
      for (const id of ids)
        if (all) next.delete(id);
        else next.add(id);
      return next;
    });
  };
  const keep = (where: "folder" | "photos", what: readonly ReceivedFile[]) =>
    void save(where, what).then((text) => {
      if (!text) return;
      setChosen(null);
      Alert.alert(text);
    });
  const remove = (what: readonly ReceivedFile[]) => askToDelete(what, () => setChosen(null));
  const press = (file: ReceivedFile) => () => (chosen ? toggle([file.id]) : preview(file));

  const render = ({ item: row }: { item: DownloadRow }) => {
    switch (row.kind) {
      case "group":
        return (
          <Group
            item={row.item}
            selecting={chosen !== null}
            onSelect={() => toggle(row.item.files.map(({ id }) => id))}
            onSave={(where) => keep(where, row.item.files)}
            onDelete={() => remove(row.item.files)}
          />
        );
      case "media":
        return (
          <View style={[grid.row, local.media]}>
            {row.files.map((file) => (
              <Pressable
                key={file.id}
                onPress={press(file)}
                onLongPress={() => toggle([file.id])}
                accessibilityRole={chosen ? "checkbox" : "button"}
                accessibilityState={chosen ? { checked: chosen.has(file.id) } : undefined}
                accessibilityLabel={file.name}
                style={({ pressed }) => [grid.cell, pressed && styles.pressed]}
              >
                <Thumb uri={file.id} image={isImage(file.name)}>
                  {chosen && (
                    <View style={local.corner}>
                      <Mark on={chosen.has(file.id)} />
                    </View>
                  )}
                </Thumb>
              </Pressable>
            ))}
          </View>
        );
      case "file":
        return (
          <Pressable
            onPress={press(row.file)}
            onLongPress={() => toggle([row.file.id])}
            accessibilityRole={chosen ? "checkbox" : "button"}
            accessibilityState={chosen ? { checked: chosen.has(row.file.id) } : undefined}
            style={({ pressed }) => [local.file, pressed && styles.pressed]}
          >
            <View style={[styles.badge, { backgroundColor: colors.soft }]}>
              <Icon name={icons.file} size={21} color={colors.accentText} />
            </View>
            <View style={styles.grow}>
              <Txt lines={1}>{row.file.name}</Txt>
              <Txt kind="label" color="muted">
                {formatBytes(row.file.size)}
              </Txt>
            </View>
            {chosen && <Mark on={chosen.has(row.file.id)} />}
          </Pressable>
        );
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <Stack.Screen
        options={{
          title: chosen ? t("downloads.selected", { number: picked.length }) : t("downloads.title"),
          ...(files.length > 0
            ? headerButton(
                colors,
                t(chosen ? "common.done" : "downloads.select"),
                () => setChosen(chosen ? null : new Set()),
                { prominent: false },
              )
            : { headerRight: undefined, unstable_headerRightItems: undefined }),
        }}
      />
      <FlatList
        data={downloadRows(items)}
        keyExtractor={(row) => row.key}
        renderItem={render}
        // The rows draw the marks of the selection.
        extraData={chosen}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingHorizontal: GUTTER, paddingBottom: insets.bottom + 100 }}
        ListEmptyComponent={
          <View style={local.empty}>
            <Txt kind="headline">{t("downloads.empty")}</Txt>
            <Txt color="muted" style={{ textAlign: "center" }}>
              {t("downloads.emptyText")}
            </Txt>
          </View>
        }
        ListFooterComponent={
          items.length > 0 ? (
            <View style={{ paddingTop: 20 }}>
              <Hint center>{t("downloads.hint")}</Hint>
            </View>
          ) : undefined
        }
      />
      {chosen && (
        <View
          style={[
            local.bar,
            {
              bottom: insets.bottom + 12,
              backgroundColor: colors.raised,
              borderColor: colors.line,
            },
          ]}
        >
          {isIOS && (
            <Action
              icon={icons.photo}
              label={t("downloads.toPhotos")}
              disabled={!fitPhotos(picked) || busy !== null}
              onPress={() => keep("photos", picked)}
            />
          )}
          <Action
            icon={icons.folder}
            label={t("downloads.toFiles")}
            disabled={picked.length === 0 || busy !== null}
            onPress={() => keep("folder", picked)}
          />
          <Action
            icon={icons.share}
            label={t("receive.share")}
            // The sheet of the system takes one file from this app.
            disabled={picked.length !== 1}
            onPress={() => share(picked[0]!)}
          />
          <Action
            icon={icons.trash}
            label={t("common.delete")}
            danger
            disabled={picked.length === 0}
            onPress={() => remove(picked)}
          />
        </View>
      )}
    </View>
  );
}

function Group({
  item,
  selecting,
  onSelect,
  onSave,
  onDelete,
}: {
  item: Received;
  selecting: boolean;
  onSelect: () => void;
  onSave: (where: "folder" | "photos") => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const colors = useColors();
  const time = new Date(Number(item.id)).toLocaleString(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <View style={local.group}>
      <View style={styles.grow}>
        <Txt kind="section" heading>
          {time}
        </Txt>
        <Txt kind="label" color="muted">
          {t("common.files", { count: item.files.length })}, {formatBytes(item.size)}
        </Txt>
      </View>
      {selecting ? (
        <Pressable
          onPress={onSelect}
          accessibilityRole="button"
          style={({ pressed }) => [local.all, pressed && styles.pressed]}
        >
          <Txt kind="label" color="accentText" style={{ fontWeight: "600" }}>
            {t("downloads.selectAll")}
          </Txt>
        </Pressable>
      ) : (
        <MenuView
          actions={[
            ...(fitPhotos(item.files) ? [{ id: "photos", title: t("downloads.toPhotos") }] : []),
            { id: "folder", title: t("downloads.toFiles") },
            {
              id: "delete",
              title: t("common.delete"),
              titleColor: colors.danger,
              attributes: { destructive: true },
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "delete") onDelete();
            else if (event === "photos" || event === "folder") onSave(event);
          }}
        >
          <View
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel={t("note.entryMenu", { name: time })}
          >
            <Icon name={icons.more} size={20} color={colors.muted} />
          </View>
        </MenuView>
      )}
    </View>
  );
}

function Mark({ on }: { on: boolean }) {
  const colors = useColors();
  return (
    <View
      style={[
        local.mark,
        on
          ? { backgroundColor: colors.accent, borderColor: colors.accent }
          : { backgroundColor: "rgba(255,255,255,0.7)", borderColor: colors.muted },
      ]}
    >
      {on && <Icon name={icons.check} size={13} color={colors.onAccent} />}
    </View>
  );
}

function Action({
  icon,
  label,
  danger,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        local.action,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Icon name={icon} size={22} color={danger ? colors.danger : colors.accentText} />
      <Txt kind="small" lines={1} color={danger ? "danger" : "text"}>
        {label}
      </Txt>
    </Pressable>
  );
}

const local = StyleSheet.create({
  group: { flexDirection: "row", alignItems: "center", paddingTop: 20, paddingBottom: 10 },
  all: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  media: { flexWrap: "nowrap", marginVertical: 0 },
  corner: { position: "absolute", top: 7, right: 7 },
  mark: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  file: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 14 },
  empty: { alignItems: "center", gap: 6, paddingTop: 80, paddingHorizontal: 24 },
  bar: {
    position: "absolute",
    left: 16,
    right: 16,
    minHeight: 64,
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    elevation: 6,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  action: { flex: 1, minHeight: 56, alignItems: "center", justifyContent: "center", gap: 3 },
});
