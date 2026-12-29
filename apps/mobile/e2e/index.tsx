/**
 * The entry of the test build. It starts like the app does, but in place of the screens it runs
 * what the end-to-end tests ask for, on the modules the screens use. `ENTRY_FILE` picks it for a
 * build (`e2e/scripts/app.mjs`), so nothing of it is in the app people get.
 */
import "../src/crypto";
import { registerRootComponent } from "expo";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { CONTROL_PORT, type Answer, type Command } from "./commands";
import { run } from "./run";

const CONTROL = `http://localhost:${CONTROL_PORT}`;

async function answer(command: Command): Promise<Answer> {
  try {
    return { ok: true, output: await run(command, CONTROL) };
  } catch (err) {
    const { code, reason, message } = err as { code?: string; reason?: string; message?: string };
    return { ok: false, error: [code, reason, message].filter(Boolean).join(" ") || String(err) };
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One command after the other, for as long as the app runs. */
async function follow(onCommand: (name: string) => void): Promise<never> {
  while (true) {
    try {
      const response = await fetch(`${CONTROL}/next`, { method: "POST" });
      if (response.status !== 200) {
        await pause(200);
        continue;
      }
      const command = (await response.json()) as Command;
      onCommand(command.name);
      await fetch(`${CONTROL}/answer/${command.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(await answer(command)),
      });
      onCommand("");
    } catch {
      // No runner yet, or it is between two tests.
      await pause(500);
    }
  }
}

function TestApp() {
  const [running, setRunning] = useState("");
  useEffect(() => void follow(setRunning), []);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Text>SkySend E2E</Text>
      <Text>{running || "waiting"}</Text>
    </View>
  );
}

registerRootComponent(TestApp);
