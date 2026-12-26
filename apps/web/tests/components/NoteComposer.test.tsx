// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const api = vi.hoisted(() => ({ createNote: vi.fn(), fetchNoteQuota: vi.fn() }));
vi.mock("../../src/lib/api.js", () => api);

import { NoteComposer } from "../../src/components/NoteComposer.js";
import { TooltipProvider } from "../../src/components/ui/tooltip.js";
import type { ServerConfig } from "../../src/lib/api.js";

const KB = 1024;
const base = {
  noteMaxSize: 100 * KB,
  noteUploadQuotaBytes: 0,
  noteStorageLow: false,
  noteExpireOptions: [3600],
  noteDefaultExpire: 3600,
  noteViewOptions: [0],
  noteDefaultViews: 0,
  forceNotePassword: false,
} as ServerConfig;

const quotaWith = (remaining: number) => ({
  enabled: true,
  limit: 10 * KB,
  used: 10 * KB - remaining,
  remaining,
  resetsAt: null,
  window: 86400,
});

const show = (config: Partial<ServerConfig> = {}, startWith: "text" | null = "text") =>
  render(
    createElement(
      TooltipProvider,
      null,
      createElement(NoteComposer, { config: { ...base, ...config }, startWith }),
    ),
  );

const editor = () => document.querySelector("textarea")!;
const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: /share.encryptShare/ });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("limits on the note tab", () => {
  it("shows neither a quota nor a notice when the server sets no limit", () => {
    show();
    expect(screen.queryByText("quota.title")).toBeNull();
    expect(screen.queryByText("note.storageLow")).toBeNull();
    expect(api.fetchNoteQuota).not.toHaveBeenCalled();
  });

  it("shows the quota and the notice above the block cards too", async () => {
    api.fetchNoteQuota.mockResolvedValue(quotaWith(5 * KB));
    show({ noteUploadQuotaBytes: 10 * KB, noteStorageLow: true }, null);
    expect(await screen.findByText("quota.title")).toBeTruthy();
    expect(screen.getByText("note.storageLow")).toBeTruthy();
  });

  it("does not send a note that is larger than what is left of the quota", async () => {
    // A padded note of 1 KB with its tag does not fit into 1 KB.
    api.fetchNoteQuota.mockResolvedValue(quotaWith(KB));
    show({ noteUploadQuotaBytes: 10 * KB });
    await screen.findByText("quota.title");
    fireEvent.change(editor(), { target: { value: "hello" } });
    expect(screen.getByText("quota.noteTooLarge")).toBeTruthy();
    expect(submit().disabled).toBe(true);
  });

  it("keeps the text and reads the quota again when the server refuses the note", async () => {
    api.fetchNoteQuota.mockResolvedValue(quotaWith(5 * KB));
    api.createNote.mockRejectedValue(
      new Error(
        "This instance does not have enough free storage for this note right now. Try again later.",
      ),
    );
    show({ noteUploadQuotaBytes: 10 * KB });
    await screen.findByText("quota.title");
    fireEvent.change(editor(), { target: { value: "hello" } });
    fireEvent.click(submit());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("errors.noteStorageFull"));
    expect(editor().value).toBe("hello");
    expect(api.fetchNoteQuota).toHaveBeenCalledTimes(2);
  });
});
