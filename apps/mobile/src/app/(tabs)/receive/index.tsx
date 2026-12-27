import { SegmentedControl } from "@expo/ui/community/segmented-control";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { parseShareLink } from "@skysend/transfer";
import { useServer } from "@/lib/config";
import { formatBytes, timeLeft } from "@/lib/format";
import { showReceived } from "@/lib/job";
import { opened } from "@/lib/opened";
import { problemText } from "@/lib/problems";
import { received } from "@/lib/received";
import { useStore } from "@/lib/store";
import { findShare } from "@/lib/transfer";
import {
  Button,
  Card,
  Field,
  Hint,
  icons,
  ItemRow,
  Page,
  Rows,
  SectionTitle,
  styles,
  tap,
  Txt,
} from "@/ui";
import { NoServer, OfflineNotice } from "@/ui/no-server";
import { PairReceive } from "@/ui/pair-receive";
import { isIOS, useColors } from "@/ui/theme";

function isShareLink(text: string): boolean {
  try {
    parseShareLink(text.trim(), ["file", "note"]);
    return true;
  } catch {
    return false;
  }
}

export default function Receive() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, config, failed } = useServer();
  const [tab, setTab] = useState(0);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const open = async (url: string) => {
    setProblem("");
    setBusy(true);
    try {
      opened.set(await findShare(url));
      router.push("/receive/open");
      setLink("");
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (!isShareLink(text)) {
      setProblem(t("receive.noClipboard"));
      return;
    }
    setLink(text.trim());
    await open(text);
  };

  const waiting = useStore(received);
  const typed = link.trim() !== "";
  return (
    <Page>
      {tab === 0 && <OfflineNotice />}
      <SegmentedControl
        values={[t("receive.byLink"), t("receive.byCode")]}
        selectedIndex={tab}
        tintColor={isIOS ? undefined : colors.soft}
        onChange={({ nativeEvent }) => {
          tap();
          setProblem("");
          setTab(nativeEvent.selectedSegmentIndex);
        }}
      />
      {tab === 0 && (
        <Card style={styles.padded}>
          <Txt kind="headline">{t("receive.label")}</Txt>
          <Field
            label={t("receive.label")}
            placeholder={t("receive.placeholder")}
            keyboardType="url"
            returnKeyType="go"
            value={link}
            onChangeText={setLink}
            onSubmitEditing={() => typed && void open(link)}
          />
          <Button
            title={t(typed ? "receive.open" : "receive.paste")}
            icon={typed ? icons.receive : icons.paste}
            busy={busy}
            onPress={() => void (typed ? open(link) : paste())}
          />
        </Card>
      )}
      {/* Stays mounted, so a look at the other half does not end a pairing that runs. */}
      <View style={[local.pane, tab !== 1 && local.hidden]}>
        {server && config ? (
          <PairReceive
            key={server}
            server={server}
            config={config}
            opening={busy}
            onOpen={(url) => void open(url)}
          />
        ) : (
          server && failed && <NoServer server={server} />
        )}
      </View>
      {problem !== "" && <Hint danger>{problem}</Hint>}
      {tab === 0 && <Hint>{t("receive.hint")}</Hint>}
      {waiting.length > 0 && (
        <>
          <SectionTitle>{t("receive.waiting")}</SectionTitle>
          <Rows>
            {waiting.map((item) => {
              const time = timeLeft(item.until);
              return (
                <ItemRow
                  key={item.id}
                  icon={icons.file}
                  title={item.name}
                  detail={
                    formatBytes(item.size) + (time ? `, ${t("receive.deletedIn", { time })}` : "")
                  }
                  onPress={() => {
                    showReceived(item);
                    router.push("/transfer");
                  }}
                />
              );
            })}
          </Rows>
        </>
      )}
    </Page>
  );
}

const local = StyleSheet.create({
  pane: { gap: 16 },
  hidden: { display: "none" },
});
