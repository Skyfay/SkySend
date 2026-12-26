import * as Clipboard from "expo-clipboard";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Text, View } from "react-native";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { startReceive } from "@/lib/job";
import { opened as openedShare } from "@/lib/opened";
import { problemText } from "@/lib/problems";
import { useStore } from "@/lib/store";
import { readNoteText, unlockFile, type FoundShare, type OpenedFile } from "@/lib/transfer";
import { Button, Card, Hint, icons, ItemRow, Page, PasswordField, Row, Rows, styles } from "@/ui";
import { useColors } from "@/ui/theme";

export default function Open() {
  const found = useStore(openedShare);
  if (!found) return null;
  return found.kind === "file" ? <FileShare found={found} /> : <NoteShare found={found} />;
}

/** The password of a share and what went wrong with it. */
function Unlock({
  busy,
  problem,
  onUnlock,
}: {
  busy: boolean;
  problem: string;
  onUnlock: (password: string) => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const go = () => password !== "" && onUnlock(password);
  return (
    <>
      <Card style={styles.padded}>
        <PasswordField
          autoFocus
          value={password}
          onChangeText={setPassword}
          returnKeyType="go"
          onSubmitEditing={go}
        />
        <Button
          title={t("receive.unlock")}
          icon={icons.lock}
          busy={busy}
          disabled={password === ""}
          onPress={go}
        />
      </Card>
      {problem !== "" && <Hint danger>{problem}</Hint>}
    </>
  );
}

function FileShare({ found }: { found: Extract<FoundShare, { kind: "file" }> }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { link, info } = found;
  const [share, setShare] = useState<OpenedFile | null>(null);
  const [busy, setBusy] = useState(!info.hasPassword);
  const [problem, setProblem] = useState("");

  const unlock = async (password: string) => {
    setBusy(true);
    setProblem("");
    try {
      setShare(await unlockFile(link, info, password));
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (info.hasPassword) return;
    let current = true;
    unlockFile(link, info, "")
      .then(
        (done) => current && setShare(done),
        (err: unknown) => current && setProblem(problemText(err)),
      )
      .finally(() => current && setBusy(false));
    return () => {
      current = false;
    };
  }, [link, info]);

  if (!share) {
    return (
      <Page>
        <Stack.Screen options={{ title: info.hasPassword ? t("receive.protected") : "" }} />
        {info.hasPassword ? (
          <Unlock busy={busy} problem={problem} onUnlock={(password) => void unlock(password)} />
        ) : problem ? (
          <Hint danger>{problem}</Hint>
        ) : (
          <ActivityIndicator />
        )}
      </Page>
    );
  }
  const { metadata } = share;
  const files =
    metadata.type === "single" ? [{ name: metadata.name, size: metadata.size }] : metadata.files;
  const title = t("common.files", { count: files.length });
  const size = metadata.type === "single" ? metadata.size : metadata.totalSize;
  const download = () => {
    void startReceive(found, share, files.length === 1 ? files[0]!.name : title);
    router.push("/transfer");
  };
  return (
    <Page>
      <Stack.Screen options={{ title }} />
      <Hint>{t("receive.from", { size: formatBytes(size), host: hostOf(link.server) })}</Hint>
      <Rows>
        {files.map((file, i) => (
          <ItemRow
            key={`${i}-${file.name}`}
            icon={icons.file}
            title={file.name}
            detail={formatBytes(file.size)}
          />
        ))}
      </Rows>
      <Limits
        until={info.expiresAt}
        label={t("receive.downloads")}
        used={info.downloadCount}
        max={info.maxDownloads}
      />
      <Button title={t("receive.download")} icon={icons.receive} onPress={download} />
      {metadata.type === "archive" && <Hint>{t("receive.asZip")}</Hint>}
    </Page>
  );
}

function NoteShare({ found }: { found: Extract<FoundShare, { kind: "note" }> }) {
  const { t } = useTranslation();
  const colors = useColors();
  const { link, info } = found;
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState("");
  const show = async (password: string) => {
    setBusy(true);
    setProblem("");
    try {
      setText(await readNoteText(link, info, password));
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const last = info.maxViews > 0 && info.maxViews - info.viewCount <= 1;
  if (text !== null) {
    return (
      <Page>
        <Stack.Screen options={{ title: t("common.note") }} />
        <Card style={styles.padded}>
          <Text selectable style={{ fontSize: 17, lineHeight: 24, color: colors.text }}>
            {text}
          </Text>
        </Card>
        <Button
          kind="plain"
          title={t(copied ? "common.copied" : "receive.copyNote")}
          icon={copied ? icons.check : icons.copy}
          onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true))}
        />
      </Page>
    );
  }
  return (
    <Page>
      <Stack.Screen
        options={{ title: t(info.hasPassword ? "receive.protectedNote" : "common.note") }}
      />
      <Hint>{t("receive.fromNote", { host: hostOf(link.server) })}</Hint>
      <Limits
        until={info.expiresAt}
        label={t("receive.views")}
        used={info.viewCount}
        max={info.maxViews}
      />
      {info.hasPassword ? (
        <Unlock busy={busy} problem={problem} onUnlock={(password) => void show(password)} />
      ) : (
        <>
          <Button
            title={t("receive.showNote")}
            icon={icons.note}
            busy={busy}
            onPress={() => void show("")}
          />
          {problem !== "" && <Hint danger>{problem}</Hint>}
        </>
      )}
      {last && <Hint>{t("receive.lastView")}</Hint>}
    </Page>
  );
}

function Limits({
  until,
  label,
  used,
  max,
}: {
  until: string;
  label: string;
  used: number;
  max: number;
}) {
  const { t } = useTranslation();
  const time = timeLeft(until);
  return (
    <View>
      <Rows>
        <Row
          key="time"
          label={t("receive.expiresIn")}
          value={time ? t("receive.in", { time }) : ""}
        />
        <Row
          key="used"
          label={label}
          value={max > 0 ? t("receive.used", { used, max }) : t("send.unlimited")}
        />
      </Rows>
    </View>
  );
}
