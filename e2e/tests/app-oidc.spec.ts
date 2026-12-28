import { adb, installApp, stopApp } from "./support/device.js";
import { expect, test } from "./support/fixtures.js";
import { randomText } from "./support/flows.js";
import { harmlessLog, runFlow } from "./support/maestro.js";

// The sign-in with OpenID Connect the way a person does it, through the browser of the system and
// back into the app. The provider signs its own certificate, which no browser knows, so Chrome on
// the emulator is told to accept it.

const CHROME = "com.android.chrome";
const FLAGS = "/data/local/tmp/chrome-command-line";

test.beforeAll(async ({ baseURL }) => {
  const port = Number(new URL(baseURL!).port);
  // The provider listens eight ports above the server, see playwright.config.ts.
  await installApp("app.apk", [port, port + 8]);
  // Runs again before a retry. A sign-in left from the first try would skip the page of the login.
  await adb("shell", "pm", "clear", CHROME);
  await adb("shell", `echo 'chrome --ignore-certificate-errors --disable-fre' > ${FLAGS}`);
  await adb("shell", "am", "set-debug-app", "--persistent", CHROME);
  await adb("shell", "am", "force-stop", CHROME);
});

test.afterAll(async () => {
  await stopApp();
  await adb("shell", "rm", "-f", FLAGS);
  await adb("shell", "am", "clear-debug-app");
  await adb("shell", "am", "force-stop", CHROME);
});

test("the app sends once its person has signed in", async ({
  baseURL,
  openRecipient,
  guard,
}, testInfo) => {
  const text = randomText("Only for members");
  guard.text(text);
  const link = await runFlow("sign-in", testInfo, { SERVER: baseURL!, TEXT: text });
  guard.secretOf(link);
  const recipient = await openRecipient();
  await recipient.goto(link);
  await recipient.getByRole("button", { name: "View note" }).click();
  await expect(recipient.getByText(text)).toBeVisible();
  await harmlessLog(guard, [link]);
});
