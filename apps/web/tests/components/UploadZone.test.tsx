// @vitest-environment jsdom
import { createElement, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

import { UploadZone } from "../../src/components/UploadZone.js";

const HOUR = 3_600_000;
const SCREENSHOT = /^clipboard-\d{4}-\d{2}-\d{2}-\d{6}\.png$/;

const screenshot = () => new File(["pixels"], "image.png", { type: "image/png" });
const copied = (name: string, type = "") =>
  new File(["data"], name, { type, lastModified: Date.now() - HOUR });

/** The page around the zone: it keeps the list, and has fields beside it like the password. */
function Page(props: { start?: File[]; maxFiles?: number; disabled?: boolean }) {
  const [files, setFiles] = useState(props.start ?? []);
  return createElement(
    "div",
    null,
    createElement("input", { "aria-label": "field" }),
    createElement("div", { contentEditable: true, "data-testid": "editor" }),
    createElement(UploadZone, {
      files,
      onFilesChange: setFiles,
      maxFiles: props.maxFiles ?? 10,
      maxSize: 1024,
      disabled: props.disabled,
    }),
  );
}

/** Pastes into an element and says whether the page took the paste. */
function paste(target: Element, files: File[]): boolean {
  const event = createEvent.paste(target, { clipboardData: { files } });
  fireEvent(target, event);
  return event.defaultPrevented;
}

const names = () =>
  screen.queryAllByRole("listitem").map((item) => item.querySelector("p")!.textContent);

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(cleanup);

describe("UploadZone paste", () => {
  it("adds a screenshot under a name with the time of the paste", () => {
    render(createElement(Page));
    expect(paste(document.body, [screenshot()])).toBe(true);
    expect(names()).toEqual([expect.stringMatching(SCREENSHOT)]);
  });

  it("keeps the files already in the list, also over several pastes", () => {
    render(createElement(Page, { start: [copied("first.pdf")] }));
    paste(document.body, [copied("second.txt"), copied("third.zip")]);
    paste(document.body, [copied("fourth.txt")]);
    expect(names()).toEqual(["first.pdf", "second.txt", "third.zip", "fourth.txt"]);
  });

  it("keeps the name of a copied file that is called image.png", () => {
    render(createElement(Page));
    paste(document.body, [copied("image.png", "image/png")]);
    expect(names()).toEqual(["image.png"]);
  });

  it("stops at the number of files the server takes", () => {
    render(createElement(Page, { start: [copied("first.pdf")], maxFiles: 2 }));
    paste(document.body, [copied("second.txt"), copied("third.zip")]);
    expect(names()).toEqual(["first.pdf", "second.txt"]);
  });

  it("leaves a paste into a field to the field", () => {
    render(createElement(Page));
    expect(paste(screen.getByLabelText("field"), [screenshot()])).toBe(false);
    expect(paste(screen.getByTestId("editor"), [screenshot()])).toBe(false);
    expect(names()).toEqual([]);
  });

  it("leaves pasted text alone", () => {
    render(createElement(Page));
    expect(paste(document.body, [])).toBe(false);
    expect(names()).toEqual([]);
  });

  it("takes no paste while it is disabled or after it is gone", () => {
    const { unmount } = render(createElement(Page, { disabled: true }));
    expect(paste(document.body, [screenshot()])).toBe(false);
    unmount();
    expect(paste(document.body, [screenshot()])).toBe(false);
  });
});
