import { SegmentedControl } from "@expo/ui/community/segmented-control";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, TextInput, View } from "react-native";
import { meetsPasswordMinimum } from "@skysend/crypto";
import type { ServerConfig } from "@skysend/transfer";
import { refreshConfig, useServer } from "@/lib/config";
import { discardPicked, pickedFile, type PickedFile } from "@/lib/files";
import { formatBytes, hostOf } from "@/lib/format";
import { startSend } from "@/lib/job";
import { problemText } from "@/lib/problems";
import { sendNote, type ShareOptions } from "@/lib/transfer";
import {
  Button,
  Card,
  Hint,
  Icon,
  IconButton,
  icons,
  ItemRow,
  Page,
  Rows,
  styles,
  tap,
  Txt,
  type IconName,
} from "@/ui";
import { ShareOptionRows, type OptionValues } from "@/ui/share-options";
import { isIOS, useColors } from "@/ui/theme";

async function pickDocuments(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.name, asset.mimeType?.startsWith("image/") ?? false),
  );
}

async function pickPhotos(): Promise<PickedFile[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    // The original as it is, nothing is converted or made smaller.
    quality: 1,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.fileName ?? asset.uri.split("/").pop()!, asset.type === "image"),
  );
}

export default function Send() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, config, failed } = useServer();
  const [tab, setTab] = useState(0);

  if (!server) {
    return (
      <Page>
        <Card style={styles.padded}>
          <Txt kind="headline" heading>
            {t("send.chooseServer")}
          </Txt>
          <Txt color="muted">{t("send.chooseServerText")}</Txt>
          <Button
            title={t("send.chooseServer")}
            icon={icons.server}
            onPress={() => router.push("/server")}
          />
        </Card>
      </Page>
    );
  }
  if (failed) {
    return (
      <Page>
        <Card style={styles.padded}>
          <Txt kind="headline" heading>
            {t("send.offline", { host: hostOf(server) })}
          </Txt>
          <Button title={t("common.retry")} onPress={() => void refreshConfig()} />
          <Button
            kind="plain"
            title={t("send.chooseServer")}
            onPress={() => router.push("/server")}
          />
        </Card>
      </Page>
    );
  }
  return (
    <Page>
      <SegmentedControl
        values={[t("send.files"), t("send.note")]}
        selectedIndex={tab}
        // Android colors the chosen half, iOS keeps the look of the system.
        tintColor={isIOS ? undefined : colors.soft}
        onChange={({ nativeEvent }) => {
          tap();
          setTab(nativeEvent.selectedSegmentIndex);
        }}
      />
      {config && (
        // Both stay mounted, so switching over loses neither the files nor the text.
        <>
          <View key={`files-${server}`} style={[local.pane, tab !== 0 && local.hidden]}>
            <FilesPane server={server} config={config} />
          </View>
          <View key={`note-${server}`} style={[local.pane, tab !== 1 && local.hidden]}>
            <NotePane server={server} config={config} />
          </View>
        </>
      )}
    </Page>
  );
}

function useOptions(expireSec: number, limit: number, forcePassword: boolean) {
  const [values, setValues] = useState<OptionValues>({
    expireSec,
    limit,
    usePassword: false,
    password: "",
  });
  const password = forcePassword || values.usePassword ? values.password : "";
  const ready = forcePassword || values.usePassword ? meetsPasswordMinimum(password) : true;
  const options: ShareOptions = { expireSec: values.expireSec, limit: values.limit, password };
  return {
    values,
    change: (change: Partial<OptionValues>) => setValues((old) => ({ ...old, ...change })),
    options,
    ready,
  };
}

function FilesPane({ server, config }: { server: string; config: ServerConfig }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const { values, change, options, ready } = useOptions(
    config.fileDefaultExpire,
    config.fileDefaultDownload,
    config.forceFilePassword,
  );

  if (!config.enabledServices.includes("file")) return <Hint>{t("send.offFiles")}</Hint>;

  const add = async (pick: () => Promise<PickedFile[]>) => {
    try {
      const picked = await pick();
      setFiles((old) => [
        ...old,
        ...picked.filter((file) => !old.some((known) => known.uri === file.uri)),
      ]);
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    }
  };
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));

  const send = async () => {
    const title = files.length === 1 ? files[0]!.name : t("common.files", { count: files.length });
    const sending = startSend(server, config, files, title, options);
    router.push("/transfer");
    if (await sending) {
      setFiles([]);
      discardPicked(files);
      change({ password: "", usePassword: false });
    }
  };

  return (
    <>
      {files.length === 0 ? (
        <Card style={local.pickers}>
          <Picker
            icon={icons.file}
            title={t("send.files")}
            detail={t("send.filesHint")}
            onPress={() => void add(pickDocuments)}
          />
          <Picker
            icon={icons.photo}
            title={t("send.photos")}
            detail={t("send.photosHint")}
            onPress={() => void add(pickPhotos)}
          />
        </Card>
      ) : (
        <Rows>
          {files.map((file) => (
            <ItemRow
              key={file.uri}
              icon={file.image ? icons.photo : icons.file}
              title={file.name}
              detail={formatBytes(file.size)}
              after={
                <IconButton
                  icon={icons.remove}
                  label={t("send.remove", { name: file.name })}
                  onPress={() => {
                    setFiles((old) => old.filter((known) => known !== file));
                    discardPicked([file]);
                  }}
                />
              }
            />
          ))}
          <View key="more" style={local.more}>
            <MoreButton
              icon={icons.file}
              title={t("send.files")}
              onPress={() => void add(pickDocuments)}
            />
            <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: colors.line }} />
            <MoreButton
              icon={icons.photo}
              title={t("send.photos")}
              onPress={() => void add(pickPhotos)}
            />
          </View>
        </Rows>
      )}
      <ShareOptionRows
        values={values}
        expireOptions={config.fileExpireOptions}
        limitOptions={config.fileDownloadOptions}
        limitLabel={t("send.downloads")}
        forcePassword={config.forceFilePassword}
        onChange={change}
      />
      {files.length > 0 && (
        <Button
          title={t("send.sendFiles", { count: files.length })}
          icon={icons.send}
          disabled={!ready || config.oidcProtectFiles}
          onPress={() => void send()}
        />
      )}
      {config.oidcProtectFiles ? (
        <Hint danger>{t("send.signIn")}</Hint>
      ) : (
        <Hint>
          {files.length === 0
            ? t("send.privacy")
            : t(files.length > 1 ? "send.zip" : "send.single", { size })}
        </Hint>
      )}
    </>
  );
}

function Picker({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [
        local.picker,
        { backgroundColor: colors.soft },
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={30} color={colors.accent} />
      <View>
        <Txt kind="headline">{title}</Txt>
        <Txt kind="small" color="muted">
          {detail}
        </Txt>
      </View>
    </Pressable>
  );
}

function MoreButton({
  icon,
  title,
  onPress,
}: {
  icon: IconName;
  title: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${t("send.more")}: ${title}`}
      style={({ pressed }) => [local.moreButton, pressed && styles.pressed]}
    >
      <Icon name={icon} size={18} color={colors.accent} />
      <Txt color="accent">{title}</Txt>
    </Pressable>
  );
}

function NotePane({ server, config }: { server: string; config: ServerConfig }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { values, change, options, ready } = useOptions(
    config.noteDefaultExpire,
    config.noteDefaultViews,
    config.forceNotePassword,
  );

  if (!config.enabledServices.includes("note")) return <Hint>{t("send.offNote")}</Hint>;

  const send = async () => {
    setBusy(true);
    try {
      const link = await sendNote(server, config, text, options);
      setText("");
      change({ password: "", usePassword: false });
      router.push({ pathname: "/link/[id]", params: { id: link.id, fresh: "1" } });
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card>
        <TextInput
          accessibilityLabel={t("send.note")}
          multiline
          value={text}
          onChangeText={setText}
          placeholder={t("send.notePlaceholder")}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          style={[local.note, { color: colors.text }]}
        />
      </Card>
      <ShareOptionRows
        values={values}
        expireOptions={config.noteExpireOptions}
        limitOptions={config.noteViewOptions}
        limitLabel={t("send.views")}
        forcePassword={config.forceNotePassword}
        onChange={change}
      />
      <Button
        title={t("send.sendNote")}
        icon={icons.send}
        busy={busy}
        disabled={!ready || text.trim() === "" || config.oidcProtectNotes}
        onPress={() => void send()}
      />
      {config.oidcProtectNotes && <Hint danger>{t("send.signIn")}</Hint>}
    </>
  );
}

const local = StyleSheet.create({
  pane: { gap: 16 },
  hidden: { display: "none" },
  pickers: { padding: 10, flexDirection: "row", gap: 10 },
  picker: {
    flex: 1,
    minHeight: 132,
    borderRadius: 18,
    borderCurve: "continuous",
    padding: 16,
    justifyContent: "space-between",
  },
  more: { flexDirection: "row" },
  moreButton: {
    flex: 1,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  note: {
    minHeight: 176,
    padding: 16,
    fontSize: 17,
    lineHeight: 24,
    textAlignVertical: "top",
  },
});
