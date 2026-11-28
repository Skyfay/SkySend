import { expect, test } from "./support/fixtures.js";
import { shareNote } from "./support/flows.js";

// Anyone with a link can craft a note. apps/web/tests/components/NoteBlocks.test.tsx feeds the
// renderers many payloads in jsdom; this sends a few through the real app into each engine,
// since the HTML parsers of Chromium, Firefox and WebKit differ, and markup that a sanitizer
// passes can turn harmful once a browser parses it again (mutation XSS). Every payload sets
// window.__xss if it runs. The CSP would block most of them anyway, so the test checks the
// rendered DOM itself rather than only that nothing ran. A Markdown block parses raw HTML and
// filters it with GitHub's allowlist, so the HTML payloads reach the sanitizer there.

const PAYLOADS = [
  "<script>window.__xss = 1</script>",
  '<img src="x" onerror="window.__xss = 1">',
  '<svg onload="window.__xss = 1"><script>window.__xss = 1</script></svg>',
  '<a href="javascript:window.__xss = 1">link</a>',
  '<details open ontoggle="window.__xss = 1">x</details>',
  '<math><mtext><table><mglyph><style><img src=x onerror="window.__xss = 1">',
  '<noscript><p title="</noscript><img src=x onerror=window.__xss=1>">',
  '<svg><a xlink:href="javascript:window.__xss = 1"><text>x</text></a><animate onbegin="window.__xss = 1" attributeName="x" dur="1s"/></svg>',
  '<iframe src="javascript:window.top.__xss = 1"></iframe><iframe srcdoc="<script>parent.__xss = 1</script>"></iframe>',
  '<form action="javascript:window.__xss = 1"><input type="text" name="password"><button formaction="javascript:window.__xss = 1">send</button></form>',
  "<style>main { display: none }</style>",
  '<p style="position: fixed; inset: 0; background: red">cover</p>',
  '<svg></p><style><a id="</style><img src=1 onerror=window.__xss=1>">',
  '<a href=" jav&#x09;ascript:window.__xss = 1">link</a><a href="vbscript:msgbox(1)">link</a>',
  '<object data="javascript:window.__xss = 1"></object><embed src="javascript:window.__xss = 1">',
  '<base href="https://attacker.example/"><meta http-equiv="refresh" content="0;url=https://attacker.example">',
];
// HTML that GitHub renders, and the Markdown block should too.
const ALLOWED = [
  "<h4>Allowed heading</h4>",
  "One<br>two, <b>bold</b> and <kbd>Ctrl</kbd>",
  "<details><summary>More</summary>\n\nHidden **text**\n\n</details>",
  '<p id="root">clobber</p>',
].join("\n\n");
const MARKDOWN = [
  ...PAYLOADS,
  "[link](javascript:window.__xss=1)",
  "[link](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "```html\n</code><script>window.__xss = 1</script>\n```",
  ALLOWED,
].join("\n\n");

test("a crafted note stays inert in the browser", async ({ page, openRecipient, guard }) => {
  guard.text(PAYLOADS[0]!);
  const link = await shareNote(page, [
    { type: "Text", text: PAYLOADS.join("\n") },
    { type: "Text", text: MARKDOWN, markdown: true },
    { type: "Code", code: PAYLOADS.join("\n"), title: PAYLOADS[1] },
    { type: "Password", value: PAYLOADS[1]! },
  ]);
  guard.secretOf(link);

  const recipient = await openRecipient();
  await recipient.goto(link);
  await recipient.getByRole("button", { name: "View note" }).click();
  // The plain text block shows the markup as text, so the note did render.
  await expect(recipient.locator("main")).toContainText(PAYLOADS[0]!);
  await recipient.getByRole("button", { name: "Reveal" }).click();

  const found = await recipient.locator("main").evaluate((main) => {
    const problems: string[] = [];
    // The app's own icons are SVGs from lucide. Any other SVG came from the note.
    const dangerous =
      "script, iframe, object, embed, form, style, link, meta, base, svg:not(.lucide), math";
    for (const element of main.querySelectorAll(dangerous)) problems.push(`<${element.tagName}>`);
    for (const element of main.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        if (name.startsWith("on") || name === "srcdoc") problems.push(`${element.tagName} ${name}`);
        if (
          /^(href|src|action|formaction|xlink:href)$/.test(name) &&
          /^\s*(javascript|data|vbscript):/i.test(value)
        ) {
          problems.push(`${element.tagName} ${name}=${value}`);
        }
      }
    }
    return problems;
  });
  expect(found, "nothing from the note runs, loads or restyles").toEqual([]);
  // An inline style from the note could cover the page. Rendered Markdown sits in .prose.
  expect(await recipient.locator("main .prose").count(), "the Markdown rendered").toBe(1);
  expect(await recipient.locator("main .prose [style]").count(), "no inline style").toBe(0);

  // The HTML GitHub allows does render, with ids that cannot clobber the page's own.
  const main = recipient.locator("main");
  await expect(main.locator("h4")).toHaveText("Allowed heading");
  await expect(main.locator("kbd")).toHaveText("Ctrl");
  await expect(main.locator("details summary")).toHaveText("More");
  await expect(main.locator("details strong")).toHaveText("text");
  await expect(main.locator("#user-content-root")).toHaveText("clobber");
  await expect(main.locator("#root")).toHaveCount(0);
  await recipient.waitForTimeout(500);
  expect(await recipient.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
});
