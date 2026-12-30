import { useLocalSearchParams, useRouter } from "expo-router";
import { Fragment, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { pickedFiles, removePicked } from "@/lib/outgoing";
import { arriving } from "@/lib/picking";
import { sectionsOf, sizeOf } from "@/lib/selection";
import { useStore } from "@/lib/store";
import { styles, Txt } from "@/ui";
import { FileGrid } from "@/ui/file-grid";
import { Page } from "@/ui/page";
import { RemoveFile } from "@/ui/remove-file";

/** What is in a chosen folder. Every file of it can stay out. */
export default function Folder() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const coming = useStore(arriving) !== null;
  const files = useStore(pickedFiles).filter(({ folder }) => folder?.id === id);
  const empty = files.length === 0;
  useEffect(() => {
    if (empty && router.canGoBack()) router.back();
  }, [empty, router]);

  const sections = sectionsOf(files);
  const below = sections.filter(({ path }) => path !== "").length;
  const size = formatBytes(sizeOf(files));
  return (
    <Page title={files[0]?.folder?.name ?? ""}>
      <View style={local.head}>
        <View style={styles.grow}>
          <Txt kind="section" heading>
            {t("common.files", { count: files.length })}
          </Txt>
          <Txt kind="label" color="muted">
            {below > 0 ? `${size}, ${t("send.subfolders", { count: below })}` : size}
          </Txt>
        </View>
        {!coming && (
          <Pressable onPress={() => removePicked(files)} hitSlop={12} accessibilityRole="button">
            <Txt kind="headline" color="danger">
              {t("send.removeFolder")}
            </Txt>
          </Pressable>
        )}
      </View>
      {sections.map(({ path, files: list }) => (
        <Fragment key={path}>
          {path !== "" && (
            <View style={local.section}>
              <Txt kind="headline" heading lines={1} style={local.path}>
                {path}
              </Txt>
              <Txt kind="label" color="muted">
                {String(list.length)}
              </Txt>
            </View>
          )}
          <FileGrid
            files={list}
            columns={3}
            corner={coming ? undefined : (file) => <RemoveFile file={file} />}
          />
        </Fragment>
      ))}
    </Page>
  );
}

const local = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 },
  section: { flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 4 },
  path: { flexShrink: 1 },
});
