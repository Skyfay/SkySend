import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Alert, View } from "react-native";
import type { ReadBlock } from "@skysend/note-format";
import { buildShareLink } from "@skysend/transfer";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { job, startReceive, whenFree } from "@/lib/job";
import { reportAbuse } from "@/lib/report";
import { opened as openedShare } from "@/lib/opened";
import { noted, problemText } from "@/lib/problems";
import { useStore } from "@/lib/store";
import { readNoteBlocks, unlockFile, type FoundShare, type OpenedFile } from "@/lib/transfer";
import {
  Button,
  Card,
  Hint,
  icons,
  INSET,
  ItemRow,
  PasswordField,
  Row,
  Rows,
  styles,
  TextButton,
  type IconName,
} from "@/ui";
import { NoteBlocks } from "@/ui/note-blocks";
import { Page } from "@/ui/page";
import { SmallPreview } from "@/ui/preview";

export default function Open() {
  const found = useStore(openedShare);
  if (!found) return null;
  return found.kind === "file" ? <FileShare found={found} /> : <NoteShare found={found} />;
}

/** Reports what a link holds, with the link itself. */
function Report({ link }: { link: FoundShare["link"] }) {
  const { t } = useTranslation();
  return (
    <TextButton
      color="muted"
      icon={icons.report}
      title={t("report.title")}
      onPress={() =>
        void reportAbuse(link.server, buildShareLink(link.server, link.type, link.id, link.secret))
      }
    />
  );
}

/** The password of a share. */
function Unlock({ busy, onUnlock }: { busy: boolean; onUnlock: (password: string) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const go = () => password !== "" && onUnlock(password);
  return (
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
  );
}

function FileShare({ found }: { found: Extract<FoundShare, { kind: "file" }> }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { link, info } = found;
  const [share, setShare] = useState<OpenedFile | null>(null);
  const [busy, setBusy] = useState(!info.hasPassword);
  const [problem, setProblem] = useState("");
  const received = useRef(false);
  useEffect(
    () =>
      job.subscribe(() => {
        if (job.get()?.received) received.current = true;
      }),
    [],
  );
  // Once the files are here, this page has nothing left to offer.
  useFocusEffect(
    useCallback(() => {
      if (received.current) router.dismissTo("/receive");
    }, [router]),
  );

  const unlock = async (password: string) => {
    setBusy(true);
    try {
      setShare(await noted("unlock-file", () => unlockFile(link, info, password)));
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (info.hasPassword) return;
    let current = true;
    noted("unlock-file", () => unlockFile(link, info, ""))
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
      <Page title={info.hasPassword ? t("receive.protected") : ""}>
        {info.hasPassword ? (
          <Unlock busy={busy} onUnlock={(password) => void unlock(password)} />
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
  const download = () =>
    whenFree(() => {
      void startReceive(found, share, files.length === 1 ? files[0]!.name : title);
      router.push("/transfer");
    });
  return (
    <Page title={title}>
      <Hint>{t("receive.from", { size: formatBytes(size), host: hostOf(link.server) })}</Hint>
      <Rows inset={INSET.item}>
        {files.map((file, i) => (
          <ItemRow
            key={`${i}-${file.name}`}
            sign={<SmallPreview name={file.name} />}
            title={file.name}
            detail={formatBytes(file.size)}
          />
        ))}
      </Rows>
      <Limits
        until={info.expiresAt}
        icon={icons.receive}
        label={t("send.downloads")}
        used={info.downloadCount}
        max={info.maxDownloads}
      />
      <Button title={t("receive.download")} icon={icons.receive} onPress={download} />
      {metadata.type === "archive" && <Hint center>{t("receive.unpacked")}</Hint>}
      <Report link={link} />
    </Page>
  );
}

function NoteShare({ found }: { found: Extract<FoundShare, { kind: "note" }> }) {
  const { t } = useTranslation();
  const { link, info } = found;
  const [blocks, setBlocks] = useState<ReadBlock[] | null>(null);
  const [busy, setBusy] = useState(false);
  const show = async (password: string) => {
    setBusy(true);
    try {
      setBlocks(await noted("open-note", () => readNoteBlocks(link, info, password)));
    } catch (err) {
      Alert.alert(t("transfer.failed"), problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const last = info.maxViews > 0 && info.maxViews - info.viewCount <= 1;
  if (blocks) {
    return (
      <Page title={t("common.note")}>
        <NoteBlocks blocks={blocks} />
        <Report link={link} />
      </Page>
    );
  }
  return (
    <Page title={t(info.hasPassword ? "receive.protectedNote" : "common.note")}>
      <Hint>{t("receive.fromNote", { host: hostOf(link.server) })}</Hint>
      <Limits
        until={info.expiresAt}
        icon={icons.eye}
        label={t("send.views")}
        used={info.viewCount}
        max={info.maxViews}
      />
      {info.hasPassword ? (
        <Unlock busy={busy} onUnlock={(password) => void show(password)} />
      ) : (
        <Button
          title={t("receive.showNote")}
          icon={icons.note}
          busy={busy}
          onPress={() => void show("")}
        />
      )}
      {last && <Hint>{t("receive.lastView")}</Hint>}
    </Page>
  );
}

function Limits({
  until,
  label,
  icon,
  used,
  max,
}: {
  icon: IconName;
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
          icon={icons.clock}
          label={t("receive.expiresIn")}
          value={time ? t("receive.in", { time }) : ""}
        />
        <Row
          key="used"
          icon={icon}
          label={label}
          value={max > 0 ? t("receive.used", { used, max }) : t("send.unlimited")}
        />
      </Rows>
    </View>
  );
}
