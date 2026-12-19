// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatPairCode } from "@skysend/crypto";
import type { PairSenderEvents, ReceiveOptions } from "@skysend/transfer";

// The hooks are thin: the pairing itself runs in @skysend/transfer, tested against the real
// relay. Here only what the hooks make of its events and its errors.

const sender = vi.hoisted(() => ({
  events: null as PairSenderEvents | null,
  confirm: vi.fn(),
  reject: vi.fn(),
  newCode: vi.fn(),
  cancel: vi.fn(() => Promise.resolve()),
}));
const receiver = vi.hoisted(() => ({
  run: (_: ReceiveOptions): Promise<string> => Promise.resolve(""),
}));

vi.mock("@/lib/api", () => ({ pairingApi: {} }));
vi.mock("@/lib/pair-kem", () => ({ pairKem: {} }));
vi.mock("@skysend/transfer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@skysend/transfer")>();
  return {
    ...actual,
    startPairSender: (options: { events: PairSenderEvents }) => {
      sender.events = options.events;
      return {
        confirm: sender.confirm,
        reject: sender.reject,
        newCode: sender.newCode,
        cancel: sender.cancel,
      };
    },
    receivePairedLink: (options: ReceiveOptions) => receiver.run(options),
  };
});

const { usePairSender } = await import("@/hooks/usePairSender");
const { usePairReceiver } = await import("@/hooks/usePairReceiver");
const { PairingError } = await import("@skysend/transfer");

const device = { browser: "firefox", system: "linux" } as const;

describe("usePairSender", () => {
  beforeEach(() => {
    sender.events = null;
    vi.clearAllMocks();
  });

  it("follows the sender from code to confirm, sending and the end", async () => {
    const { result, unmount } = renderHook(() => usePairSender("https://x.test/file/a#b", true));
    expect(result.current.view).toEqual({ phase: "starting" });
    await waitFor(() => expect(sender.events).not.toBeNull());
    const events = sender.events!;

    act(() => events.onCode("007-8173-5091", 1000));
    expect(result.current.view).toEqual({
      phase: "code",
      code: "007-8173-5091",
      expiresAt: 1000,
      connecting: false,
    });
    act(() => events.onConnecting?.());
    expect(result.current.view).toMatchObject({ connecting: true });
    act(() => events.onIdle?.());
    expect(result.current.view).toMatchObject({ connecting: false });
    act(() => events.onFailedAttempt(2, 10));
    expect(result.current.failures).toBe(2);

    act(() => events.onConfirm(device, 2000));
    expect(result.current.view).toEqual({ phase: "confirm", device, confirmBy: 2000 });
    // Connecting and idle only change a code on screen, never the question.
    act(() => events.onConnecting?.());
    act(() => events.onIdle?.());
    expect(result.current.view.phase).toBe("confirm");

    result.current.confirm();
    result.current.reject();
    result.current.newCode();
    expect(sender.confirm).toHaveBeenCalled();
    expect(sender.reject).toHaveBeenCalled();
    expect(sender.newCode).toHaveBeenCalled();

    act(() => events.onSending?.());
    expect(result.current.view).toEqual({ phase: "sending" });
    act(() => events.onEnd("sent"));
    expect(result.current.view).toEqual({ phase: "end", end: "sent" });

    unmount();
    expect(sender.cancel).toHaveBeenCalled();
  });

  it("cancels when the page goes away and starts over on restart", async () => {
    const { result } = renderHook(() => usePairSender("https://x.test/file/a#b", true));
    await waitFor(() => expect(sender.events).not.toBeNull());
    window.dispatchEvent(new Event("pagehide"));
    expect(sender.cancel).toHaveBeenCalledTimes(1);

    act(() => sender.events!.onFailedAttempt(3, 10));
    sender.events = null;
    act(() => result.current.restart());
    expect(result.current.view).toEqual({ phase: "starting" });
    expect(result.current.failures).toBe(0);
    await waitFor(() => expect(sender.events).not.toBeNull());
  });

  it("opens nothing while inactive", async () => {
    renderHook(() => usePairSender("https://x.test/file/a#b", false));
    await new Promise((r) => setTimeout(r, 10));
    expect(sender.events).toBeNull();
  });
});

describe("usePairReceiver", () => {
  const code = formatPairCode(7, "8173509");

  it("checks the code before it asks anyone", async () => {
    let asked = false;
    receiver.run = () => {
      asked = true;
      return Promise.resolve("");
    };
    const { result } = renderHook(() => usePairReceiver());
    await act(() => result.current.submit("007-8173", 3));
    expect(result.current.state).toEqual({ phase: "enter", problem: "incomplete" });
    await act(() => result.current.submit(`${code}12`, 3));
    expect(result.current.state).toEqual({ phase: "enter", problem: "too_long" });
    const wrong = `${code.slice(0, -1)}${(Number(code.at(-1)) + 1) % 10}`;
    await act(() => result.current.submit(wrong, 3));
    expect(result.current.state).toEqual({ phase: "enter", problem: "checksum" });
    expect(asked).toBe(false);
  });

  it("shows the link it got, with the steps on the way", async () => {
    receiver.run = async (options) => {
      options.onStatus?.("confirming");
      return "https://x.test/note/a#b";
    };
    const { result } = renderHook(() => usePairReceiver());
    await act(() => result.current.submit(code, 3));
    expect(result.current.state).toEqual({ phase: "received", link: "https://x.test/note/a#b" });
  });

  it("names the reason of a failed attempt, and the origin a code belongs to", async () => {
    receiver.run = () => Promise.reject(new PairingError("origin_mismatch", "https://other.test"));
    const { result } = renderHook(() => usePairReceiver());
    await act(() => result.current.submit(code, 3));
    expect(result.current.state).toEqual({
      phase: "enter",
      problem: "origin_mismatch",
      expectedOrigin: "https://other.test",
    });

    receiver.run = () => Promise.reject(new TypeError("Failed to fetch"));
    await act(() => result.current.submit(code, 3));
    expect(result.current.state).toMatchObject({ phase: "enter", problem: "unavailable" });
  });

  it("goes back to the field on cancel and ignores the attempt it stopped", async () => {
    let fail: (error: unknown) => void = () => {};
    receiver.run = (options) =>
      new Promise((_, reject) => {
        fail = reject;
        options.signal?.addEventListener("abort", () => undefined);
      });
    const { result } = renderHook(() => usePairReceiver());
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.submit(code, 3);
    });
    await waitFor(() => expect(result.current.state.phase).toBe("connecting"));
    act(() => result.current.cancel());
    fail(new PairingError("expired"));
    await act(() => pending);
    expect(result.current.state).toEqual({ phase: "enter", problem: null });
  });
});
