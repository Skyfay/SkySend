// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const server = vi.hoisted(() => ({ appButton: true }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../src/hooks/useServerConfig.js", () => ({
  useServerConfig: () => ({ config: server }),
}));

const copyText = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("../../src/lib/clipboard.js", () => ({ copyText }));

import { OpenInApp } from "../../src/components/OpenInApp.js";

const share = <OpenInApp type="file" id="abc" secret="key" />;
const button = () => screen.queryByRole("link", { name: "openInApp.button" });
const help = () => screen.queryByText("openInApp.helpTitle");

function tap() {
  // jsdom cannot open the address, which is not what counts here.
  button()!.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(button()!);
}

function setHidden(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  server.appButton = true;
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("OpenInApp", () => {
  it("shows nothing on a computer or when the operator switched it off", () => {
    server.appButton = false;
    expect(render(share).container.innerHTML).toBe("");
    server.appButton = true;
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0)");
    expect(render(share).container.innerHTML).toBe("");
  });

  it("offers other ways when the page stays in front after a tap", () => {
    render(share);
    expect(button()!.getAttribute("href")).toContain(encodeURIComponent("/file/abc#key"));
    tap();
    expect(help()).toBeNull();
    act(() => void vi.advanceTimersByTime(2000));
    expect(help()).not.toBeNull();
    expect(screen.getByRole("link", { name: /openInApp.get/ }).getAttribute("href")).toContain(
      "apps.apple.com",
    );
  });

  it("still offers them when the browser loaded the page again, but not much later", () => {
    render(share);
    tap();
    cleanup();
    render(share);
    expect(help()).not.toBeNull();
    cleanup();
    vi.advanceTimersByTime(60_000);
    render(share);
    expect(help()).toBeNull();
  });

  it("copies the whole link", () => {
    render(share);
    tap();
    act(() => void vi.advanceTimersByTime(2000));
    fireEvent.click(screen.getByRole("button", { name: /openInApp.copy/ }));
    expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/file/abc#key`);
  });

  it("works where the browser blocks its storage", () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    render(share);
    expect(help()).toBeNull();
    tap();
    act(() => void vi.advanceTimersByTime(2000));
    expect(help()).not.toBeNull();
  });

  it("offers nothing when the app opened, also after coming back", () => {
    render(share);
    tap();
    act(() => setHidden(true));
    act(() => void vi.advanceTimersByTime(5000));
    act(() => setHidden(false));
    act(() => void vi.advanceTimersByTime(5000));
    expect(help()).toBeNull();
  });
});
