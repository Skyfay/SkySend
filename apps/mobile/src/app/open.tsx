import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Alert, View } from "react-native";
import type { ReadBlock } from "@skysend/note-format";
import { buildShareLink } from "@skysend/transfer";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { job, startReceive, whenFree } from "@/lib/job";
import { offline } from "@/lib/network";
import { opened as openedShare, type ArrivedLink } from "@/lib/opened";
import { failureOf, noted, problemText } from "@/lib/problems";
import { received, type Received } from "@/lib/received";
import { reportAbuse } from "@/lib/report";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  findShare,
  readNoteBlocks,
  unlockFile,
  type FoundShare,
  type OpenedFile,
} from "@/lib/transfer";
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
  Sign,
  styles,
  TextButton,
  Txt,
  type IconName,
} from "@/ui";
import { DownloadCard } from "@/ui/download-card";
import { NoteBlocks } from "@/ui/note-blocks";
import { Page } from "@/ui/page";
import { SmallPreview } from "@/ui/preview";
import { TransferTile } from "@/ui/transfer-tile";

export default function Open() {
  const found = useStore(openedShare);
  if (!found) return null;
  if (found.kind === "arrived") return <LookUp arrived={found} />;
  return found.kind === "file" ? <FileShare found={found} /> : <NoteShare found={found} />;
}

/** Looks up a link from outside of the app, where no other page could show that it works on it. */
function LookUp({ arrived }: { arrived: ArrivedLink }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  // A page that is about to close has no focus, so only the newest one asks.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      const close = {
        text: t("common.close"),
        style: "cancel" as const,
        onPress: () => router.back(),
      };
      const failed = (err: unknown) => {
        if (!current) return;
        const { problem, status = 0 } = failureOf(err);
        if (problem !== "network" && status < 500) {
          Alert.alert(t("transfer.failed"), problemText(err), [close]);
          return;
        }
        const retry = { text: t("common.retry"), onPress: () => setAttempt(attempt + 1) };
        if (offline.get()) {
          Alert.alert(t("offline.title"), undefined, [close, retry]);
          return;
        }
        const host = hostOf(new URL(arrived.url).origin);
        Alert.alert(t("send.offline", { host }), t("openLink.unreachable"), [close, retry]);
      };
      noted("find-link", () => findShare(arrived.url)).then((found) => {
        if (current) openedShare.set(found);
      }, failed);
      return () => {
        current = false;
      };
    }, [arrived, attempt, router, t]),
  );
  return (
    <Page title="">
      <ActivityIndicator />
    </Page>
  );
}

/** Where a share comes from. A server nobody used here before gets a card of its own. */
function From({ server, size }: { server: string; size?: string }) {
  const { t } = useTranslation();
  const { server: own, servers } = useStore(settings);
  const host = hostOf(server);
  if (own && (own === server || servers.some(({ url }) => url === server))) {
    return (
      <Hint>{size ? t("receive.from", { size, host }) : t("receive.fromNote", { host })}</Hint>
    );
  }
  const label = t(own ? "openLink.newServer" : "openLink.fromServer");
  return (
    <Card style={[styles.padded, { flexDirection: "row", gap: 14 }]}>
      <Sign icon={icons.server} />
      <View style={styles.grow}>
        <Txt kind="label" color="muted">
          {size ? `${label}, ${size}` : label}
        </Txt>
        <Txt kind="headline">{host}</Txt>
        <Txt kind="label" color="muted" style={{ marginTop: 6 }}>
          {t("openLink.about")}
          {own && ` ${t("openLink.stays", { host: hostOf(own) })}`}
        </Txt>
      </View>
    </Card>
  );
}

/** The way on for someone who got a link before choosing a server. */
function SendToo() {
  const { t } = useTranslation();
  const router = useRouter();
  if (useStore(settings).server) return null;
  return (
    <Rows>
      <ItemRow
        sign={<Sign icon={icons.send} />}
        title={t("openLink.sendToo")}
        detail={t("openLink.sendTooText")}
        onPress={() => router.back()}
      />
    </Rows>
  );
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
  const { server } = useStore(settings);
  const items = useStore(received);
  const current = useStore(job);
  const [done, setDone] = useState<Received | null>(null);
  useEffect(
    () =>
      job.subscribe(() => {
        const result = job.get()?.received;
        if (result) setDone(result);
      }),
    [],
  );
  // Once the files are here, this page has nothing left to offer. Without a server there are no
  // tabs that show them and the transfer, so both stay on this page.
  useFocusEffect(
    useCallback(() => {
      if (done && server) router.dismissTo("/receive");
    }, [done, server, router]),
  );
  const here = !server && done && items.find(({ id }) => id === done.id);
  const running = !server && current && current.phase !== "done";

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
      <From server={link.server} size={formatBytes(size)} />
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
      {here ? (
        <DownloadCard item={here} />
      ) : running ? (
        <Card style={{ height: 56 }}>
          <TransferTile />
        </Card>
      ) : (
        <Button title={t("receive.download")} icon={icons.receive} onPress={download} />
      )}
      {metadata.type === "archive" && <Hint center>{t("receive.unpacked")}</Hint>}
      <Report link={link} />
      <SendToo />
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
        <SendToo />
      </Page>
    );
  }
  return (
    <Page title={t(info.hasPassword ? "receive.protectedNote" : "common.note")}>
      <From server={link.server} />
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
      <SendToo />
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
