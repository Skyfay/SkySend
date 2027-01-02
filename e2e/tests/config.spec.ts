import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { cli, cliError, cliWithLogin } from "./support/cli.js";
import { readSnapshot } from "./support/compat.js";
import { expect, test } from "./support/fixtures.js";
import {
  downloadFile,
  randomFile,
  randomPassword,
  randomText,
  readLink,
  shareFiles,
  shareNote,
  unlock,
} from "./support/flows.js";
import {
  createRequest,
  downloadFromInbox,
  inboxRow,
  openInbox,
  sendToRequest,
} from "./support/requests.js";

// Each block runs against a server of its own with one setting changed, see variant() in
// playwright.config.ts, which picks the block by the [tag] in its title.

test.describe("[branding]", () => {
  test("the first render already shows the custom branding", async ({ page }) => {
    // The server writes the config into the page, so the app must not wait for /api/config.
    // A request for it is held forever and recorded, which would leave the built-in branding up.
    let configRequested = false;
    await page.route("**/api/config", () => {
      configRequested = true;
    });
    // Every text the logo link ever shows, from the first time React puts it into the page.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { brandingSeen: string[] }).brandingSeen = seen;
      new MutationObserver(() => {
        const link = document.querySelector('a[href="/"]');
        const shown =
          link && `${link.textContent}|${link.querySelector("img")?.getAttribute("src")}`;
        if (shown && seen.at(-1) !== shown) seen.push(shown);
      }).observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
    });

    await page.goto("/");
    await expect(page.getByRole("link", { name: "E2E Branding" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Request" })).toBeVisible();
    await expect(page).toHaveTitle(/^E2E Branding \| /);
    await expect(page.locator("link[rel='icon']")).toHaveAttribute("href", "/logo.png");
    await expect(page.locator("style#skysend-accent")).toHaveCount(1);

    const seen = await page.evaluate(
      () => (window as unknown as { brandingSeen: string[] }).brandingSeen,
    );
    expect(seen).toEqual(["E2E Branding|/logo.png"]);
    expect(configRequested).toBe(false);
  });

  test("the built-in green never shows, the page background included", async ({ page }) => {
    // Every channel triple of the built-in accent: the shades index.css carries before an
    // accent applies. A computed color holding one of them is the green showing through.
    const css = await readFile(new URL("../../apps/web/src/index.css", import.meta.url), "utf8");
    const green = [
      ...new Set(
        [
          ...css.matchAll(
            /--color-primary(?:-text|-soft|-line|-glow)?:\s*(#[0-9a-f]{6}|rgba\([^)]*\))/gi,
          ),
        ].map(([, value]) =>
          value!.startsWith("#")
            ? [1, 3, 5].map((i) => parseInt(value!.slice(i, i + 2), 16)).join(", ")
            : value!.slice(5).split(",").slice(0, 3).join(",").trim(),
        ),
      ),
    ];
    expect(green.length).toBeGreaterThan(1);

    // Held back like on a slow connection: until the bundle runs, only the server's HTML and
    // CSS paint, and the Midnight theme lights the page background from the accent.
    await page.route(/\/assets\/.*\.js$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });
    // Every frame from the first one, the background of the page and the colors of every element
    // the app draws, ::before included. A color transition starts at its old value, so a fade
    // from green shows up in its first frame.
    await page.addInitScript((triples: string[]) => {
      const props = [
        "color",
        "background-color",
        "background-image",
        "border-top-color",
        "box-shadow",
      ];
      const w = window as unknown as Record<string, unknown>;
      const found: string[] = [];
      const backgrounds: string[] = [];
      w.greenFound = found;
      w.backgrounds = backgrounds;
      const check = (el: Element, pseudo?: string) => {
        const style = getComputedStyle(el, pseudo);
        for (const prop of props) {
          const value = style.getPropertyValue(prop);
          if (triples.some((t) => value.includes(`(${t}`))) {
            found.push(`${el.tagName.toLowerCase()}${pseudo ?? ""} ${prop}: ${value}`);
          }
        }
      };
      const start = performance.now();
      const tick = () => {
        if (document.body) {
          const background = getComputedStyle(document.body).backgroundImage;
          if (backgrounds.at(-1) !== background) backgrounds.push(background);
          document.querySelectorAll("#root *").forEach((el) => {
            check(el);
            check(el, "::before");
          });
        }
        if (performance.now() - start < 3000) requestAnimationFrame(tick);
        else w.done = true;
      };
      requestAnimationFrame(tick);
    }, green);

    await page.goto("/");
    await expect(page.getByRole("link", { name: "E2E Branding" })).toBeVisible();
    await page.waitForFunction(() => (window as unknown as Record<string, unknown>).done);

    const { found, backgrounds } = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return { found: w.greenFound as string[], backgrounds: w.backgrounds as string[] };
    });
    expect(found).toEqual([]);
    // The background while the bundle was still loading is the one the app ends with.
    expect(backgrounds).toHaveLength(1);
    expect(backgrounds[0]).toContain("gradient");
  });

  test("only the home page names itself as the canonical address", async ({ page, baseURL }) => {
    const canonical = page.locator("link[rel='canonical']");
    await page.goto("/");
    await expect(canonical).toHaveAttribute("href", `${baseURL}/`);
    const site = await page.locator("script[type='application/ld+json']").textContent();
    expect(JSON.parse(site ?? "")).toMatchObject({ name: "E2E Branding", url: `${baseURL}/` });

    // Browsers share the canonical address, so it must not stay behind when the app moves on.
    await page.getByRole("link", { name: "Request" }).click();
    await expect(page).toHaveURL(/\/requests$/);
    await expect(canonical).toHaveCount(0);

    await page.goto("/how");
    await expect(page.locator("main")).toBeVisible();
    await expect(canonical).toHaveCount(0);
  });

  test("index.html leads to the home page instead of showing its placeholders", async ({
    page,
    baseURL,
  }) => {
    const response = await page.goto("/index.html");
    expect(response?.request().redirectedFrom()?.url()).toBe(`${baseURL}/index.html`);
    await expect(page).toHaveURL(`${baseURL}/`);
    expect(await response?.text()).not.toMatch(/__[A-Z_]+__/);
  });

  test("search engines may list the home page but no page of a link", async ({ request }) => {
    const robots = async (path: string) => (await request.get(path)).headers()["x-robots-tag"];
    expect(await robots("/")).toBeUndefined();
    expect(await robots("/how")).toBeUndefined();
    for (const page of ["file", "note", "request", "inbox", "d"]) {
      expect(await robots(`/${page}/00000000-0000-4000-8000-000000000000`)).toBe("noindex");
    }
  });
});

test.describe("[forced-passwords]", () => {
  test("a file waits for a password before it uploads", async ({ page, openRecipient, guard }) => {
    const file = randomFile(30_000);
    const password = randomPassword();
    guard.text(file.name, password);
    guard.content(file.name, file.buffer);

    await page.goto("/");
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(file);
    const upload = page.getByRole("button", { name: "Encrypt and upload" });
    await expect(page.getByRole("switch", { name: "Password" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Password" })).toBeDisabled();
    await expect(upload).toBeDisabled();
    await page.getByPlaceholder("Enter password (required)").fill(password);
    await upload.click();
    const link = await readLink(page, "Share this link");
    guard.secretOf(link);

    const recipient = await openRecipient();
    await recipient.goto(link);
    await expect(recipient.getByText("This file is password-protected")).toBeVisible();
    await unlock(recipient, password);
    const received = await downloadFile(recipient);
    expect(received.data.equals(file.buffer)).toBe(true);
  });

  test("a note and a request wait for a password too", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tab", { name: /^Note/ }).click();
    await page.getByRole("button", { name: /^Text/ }).click();
    await page.getByRole("textbox", { name: "Text", exact: true }).fill(randomText("Forced"));
    await expect(page.getByRole("switch", { name: "Password" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Password" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Encrypt and share" })).toBeDisabled();

    await page.goto("/requests");
    await expect(page.getByRole("switch", { name: "Password" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Password" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Create request" })).toBeDisabled();
    await page.getByPlaceholder("Enter password (required)").fill(randomPassword());
    await expect(page.getByRole("button", { name: "Create request" })).toBeEnabled();
  });
});

test.describe("[files-only]", () => {
  test("only files can be shared", async ({ page, guard }) => {
    const file = randomFile(20_000);
    guard.text(file.name);
    await page.goto("/");
    await expect(page.getByRole("tab", { name: /^Note/ })).toHaveCount(0);
    guard.secretOf(await shareFiles(page, [file]));

    await page.goto("/requests");
    await expect(page.getByText("Page not found")).toBeVisible();
  });
});

test.describe("[notes-only]", () => {
  test("only notes can be shared", async ({ page, openRecipient, guard }) => {
    const text = randomText("Only notes");
    guard.text(text);
    await page.goto("/");
    await expect(page.getByRole("tab", { name: /^File/ })).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);

    // Without tabs the note form is the page, shareNote's click on the tab is not needed.
    await page.getByRole("button", { name: /^Text/ }).click();
    await page.getByRole("textbox", { name: "Text", exact: true }).fill(text);
    await page.getByRole("button", { name: "Encrypt and share" }).click();
    const link = await readLink(page, "Share this link");
    guard.secretOf(link);
    const recipient = await openRecipient();
    await recipient.goto(link);
    await recipient.getByRole("button", { name: "View note" }).click();
    await expect(recipient.getByText(text)).toBeVisible();

    await page.goto("/requests");
    await expect(page.getByText("Page not found")).toBeVisible();
  });
});

test.describe("[requests-only]", () => {
  test("the start page leads to the request form", async ({ page, guard }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/requests$/);
    const { uploadLink, inboxLink } = await createRequest(page);
    await guard.requestLinks(uploadLink, inboxLink);
  });
});

test.describe("[p256-off]", () => {
  test("links with the old encryption say that they are retired, new ones work", async ({
    page,
    baseURL,
    openRecipient,
    guard,
  }, testInfo) => {
    const { shares } = readSnapshot("v3.8.0");
    const open = shares.find((share) => share.kind === "open-request")!;
    const inbox = shares.find((share) => share.kind === "inbox" && !share.password)!;
    if (open.kind !== "open-request" || inbox.kind !== "inbox") throw new Error("No requests");
    const url = (path: string) => new URL(path, baseURL).href;
    const home = testInfo.outputPath("home");
    const file = randomFile(40_000);
    guard.text(file.name);
    guard.content(file.name, file.buffer);
    const path = testInfo.outputPath(file.name);
    await writeFile(path, file.buffer);

    await page.goto(url(open.uploadLink));
    await expect(page.getByText("This link is no longer supported")).toBeVisible();
    await expect(page.getByText("Ask the person who sent it for a new link")).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    const reader = await openRecipient();
    await reader.goto(url(inbox.inboxLink));
    await expect(reader.getByText("This link is no longer supported")).toBeVisible();
    expect((await cliError(["upload", "--to", url(open.uploadLink), path], home)).error).toContain(
      "This request uses an old encryption that is no longer supported.",
    );
    expect((await cliError(["inbox", url(inbox.inboxLink)], home)).error).toContain(
      "This inbox uses an old encryption that is no longer supported.",
    );

    const { uploadLink, inboxLink } = await createRequest(page);
    await guard.requestLinks(uploadLink, inboxLink);
    await sendToRequest(await openRecipient(), uploadLink, { files: [file] });
    const current = await openRecipient();
    await openInbox(current, inboxLink);
    const received = await downloadFromInbox(inboxRow(current, file.name));
    expect(received.data.equals(file.buffer)).toBe(true);
    expect((await cli(["inbox", inboxLink], home)).uploads).toHaveLength(1);
  });
});

test.describe("[slow-uploads]", () => {
  test("a cancelled upload leaves no link behind", async ({ page }) => {
    // About six seconds at the speed limit of this server, plenty of time to cancel.
    const file = randomFile(6 * 1024 * 1024);
    await page.goto("/");
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(file);
    await page.getByRole("button", { name: "Encrypt and upload" }).click();
    await page.getByRole("button", { name: "Cancel upload" }).click();

    // The form comes back with the file still picked, and nothing was shared.
    await expect(page.getByRole("button", { name: "Encrypt and upload" })).toBeVisible();
    await expect(page.getByLabel("Share this link")).toHaveCount(0);
    await page.goto("/uploads");
    await expect(page.getByText("No uploads yet")).toBeVisible();
  });
});

test.describe("[storage-limit]", () => {
  // The server's refusal is English and differs from the sentence of en.json, so seeing the
  // latter proves the whole way from the server to the translated toast.
  const notice = "This server is running low on storage";
  const toast = "This server does not have enough free storage for this upload right now.";
  const raw = "This instance does not have enough free storage";

  test("a full instance shows a notice and refuses uploads with its own toast", async ({
    page,
    guard,
  }) => {
    const first = randomFile(1_600_000);
    const second = randomFile(1_600_000);
    const third = randomFile(1_600_000);
    for (const file of [first, second, third]) guard.text(file.name);

    await page.goto("/");
    await expect(page.locator('input[type="file"]:not([webkitdirectory])')).toBeAttached();
    await expect(page.getByText(notice)).toHaveCount(0);
    guard.secretOf(await shareFiles(page, [first]));

    // The page reads storageLow when it loads, so it shows the notice after a reload.
    await page.reload();
    await expect(page.getByText(notice)).toBeVisible();
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(second);
    await page.getByRole("button", { name: "Encrypt and upload" }).click();
    await expect(page.getByText(toast)).toBeVisible();
    await expect(page.getByText(raw)).toHaveCount(0);
    await expect(page.getByLabel("Share this link")).toHaveCount(0);

    // An upload into a request takes another way to the toast, through the request worker.
    const { uploadLink, inboxLink } = await createRequest(page);
    await guard.requestLinks(uploadLink, inboxLink);
    await page.goto(uploadLink);
    await expect(page.getByText(notice)).toBeVisible();
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(third);
    await page.getByRole("button", { name: "Encrypt and send" }).click();
    await expect(page.getByText(toast)).toBeVisible();
    await expect(page.getByText(raw)).toHaveCount(0);
    await expect(page.getByText("Delivered", { exact: true })).toHaveCount(0);
  });

  test("notes have limits of their own, and a refused note keeps its text", async ({
    page,
    guard,
  }) => {
    const noteNotice = "This server is running low on storage for notes";
    const long = (label: string) => `${randomText(label)} ${"x".repeat(60_000)}`;
    const [first, second] = [long("First"), long("Second")];
    guard.text(first);
    guard.text(second);

    guard.secretOf(await shareNote(page, [{ type: "Text", text: first }]));
    await page.goto("/");
    await page.getByRole("tab", { name: /^Note/ }).click();
    await expect(page.getByText(noteNotice)).toBeVisible();
    await expect(page.getByText("Upload Quota")).toBeVisible();
    await page.getByRole("button", { name: /^Text/ }).click();
    const editor = page.getByRole("textbox", { name: "Text" });
    await editor.fill(second);
    await page.getByRole("button", { name: "Encrypt and share" }).click();
    await expect(
      page.getByText("This server does not have enough free storage for this note right now."),
    ).toBeVisible();
    await expect(page.getByText(raw)).toHaveCount(0);
    await expect(editor).toHaveValue(second);
  });
});

test.describe("[oidc]", () => {
  test("sharing waits for a login, reading does not", async ({ page, openRecipient, guard }) => {
    const file = randomFile(30_000);
    guard.text(file.name);
    guard.content(file.name, file.buffer);

    await page.goto("/");
    await expect(page.getByText("Login required to upload")).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);

    // The development login form of the test provider takes any login, then asks for consent.
    await page.getByRole("link", { name: "Login with SSO" }).click();
    await page.locator('input[name="login"]').fill("e2e-user");
    await page.locator('input[name="password"]').fill("any-password");
    await page.getByRole("button", { name: "Sign-in" }).click();
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.locator('input[type="file"]:not([webkitdirectory])')).toHaveCount(1);
    const link = await shareFiles(page, [file]);
    guard.secretOf(link);

    // Whoever holds the link reads without an account.
    const recipient = await openRecipient();
    await recipient.goto(link);
    const received = await downloadFile(recipient);
    expect(received.data.equals(file.buffer)).toBe(true);
  });

  test("the mobile app logs in with a code that only it can use", async ({
    page,
    request,
    baseURL,
  }) => {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    await page.goto(`/auth/login?app_challenge=${challenge}`);
    await page.locator('input[name="login"]').fill("e2e-app-user");
    await page.locator('input[name="password"]').fill("any-password");
    await page.getByRole("button", { name: "Sign-in" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText(/app on this device wants to sign in as/)).toBeVisible();
    await page.getByRole("button", { name: "Allow" }).click();

    // No app takes the address here, so the page stays and offers it as a link.
    const back = await page.getByRole("link", { name: "Back to the app" }).getAttribute("href");
    const code = /^skysend:\/\/auth\?code=([\w-]{43})$/.exec(back ?? "")?.[1];
    expect(code).toBeDefined();
    // The app keeps the session, the browser it borrowed gets none.
    const cookies = await page.context().cookies();
    expect(cookies.filter(({ name }) => name.endsWith("skysend-auth"))).toEqual([]);

    const redeem = () => request.post("/auth/app/token", { data: { code, verifier } });
    const { token } = (await (await redeem()).json()) as { token: string };
    expect((await redeem()).status()).toBe(404);

    const init = (authorization?: string) =>
      fetch(`${baseURL}/api/upload/init`, {
        method: "POST",
        headers: authorization ? { authorization } : {},
      }).then(({ status }) => status);
    expect(await init()).toBe(401);
    // Past the login, the server misses the headers of the upload.
    expect(await init(`Bearer ${token}`)).toBe(400);
    await request.post("/auth/app/logout", { headers: { authorization: `Bearer ${token}` } });
    expect(await init(`Bearer ${token}`)).toBe(401);
  });

  test("the CLI logs in through the browser and sends over the WebSocket", async ({
    page,
    baseURL,
    openRecipient,
    guard,
  }, testInfo) => {
    test.skip(process.platform !== "linux", "The stand-in for the browser opener is xdg-open");
    const file = randomFile(300_000);
    guard.text(file.name);
    guard.content(file.name, file.buffer);
    const path = testInfo.outputPath(file.name);
    await writeFile(path, file.buffer);

    // The CLI prints the login address, the page logs in there and allows the CLI, the server
    // sends the session back to the CLI on 127.0.0.1, and the CLI sends it with the WebSocket
    // handshake.
    const home = testInfo.outputPath("home");
    const sent = await cliWithLogin(["upload", path, "--server", baseURL!], home, async (url) => {
      await page.goto(url);
      await page.locator('input[name="login"]').fill("e2e-cli-user");
      await page.locator('input[name="password"]').fill("any-password");
      await page.getByRole("button", { name: "Sign-in" }).click();
      await page.getByRole("button", { name: "Continue" }).click();
      // The instance asks before the session goes to the CLI (GHSA-8m5x-35mm-7jmw).
      await expect(page.getByText(/wants to sign in as e2e-cli-user/)).toBeVisible();
      await page.getByRole("button", { name: "Allow" }).click();
      await expect(page.getByText("Login successful")).toBeVisible();
    });
    const link = String(sent.url);
    guard.secretOf(link);
    expect(sent.transport).toBe("ws");

    const recipient = await openRecipient();
    await recipient.goto(link);
    const received = await downloadFile(recipient);
    expect(received.data.equals(file.buffer)).toBe(true);
  });
});
