// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { UploadResult } from "../../src/hooks/useUpload";

// ── Worker mock ───────────────────────────────────────────────────────────────

// jsdom has no Worker implementation. We replace it with a controllable mock
// so tests can simulate messages from the upload worker without a real bundle.
class MockWorker {
  static lastInstance: MockWorker | null = null;

  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn(() => {
    MockWorker.lastInstance = null;
  });

  constructor() {
    MockWorker.lastInstance = this;
  }

  /** Trigger a message as if it came from the worker. */
  emit(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  /** Trigger an error as if it came from the worker. */
  emitError(message: string) {
    this.onerror?.(new ErrorEvent("error", { message }));
  }
}

// ── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock("../../src/lib/upload-store.js", () => ({
  saveUpload: vi.fn().mockResolvedValue(undefined),
}));

// The real size check of the metadata, fixed random bytes.
vi.mock("@skysend/crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@skysend/crypto")>()),
  generateSecret: vi.fn(() => new Uint8Array(32).fill(1)),
  generateSalt: vi.fn(() => new Uint8Array(32).fill(2)),
}));

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  MockWorker.lastInstance = null;
  vi.stubGlobal("Worker", MockWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeFile(name = "test.txt", content = "hello"): File {
  return new File([content], name, { type: "text/plain" });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("useUpload", () => {
  it("uploads into a file request without a share link or a history entry", async () => {
    const { saveUpload } = await import("../../src/lib/upload-store.js");
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    const recipient = { suite: 1 as const, publicKey: new Uint8Array(65).fill(4) };

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 0,
        expireSec: 0,
        password: "",
        request: { id: "req-1", uploadToken: "token", recipient },
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    const worker = MockWorker.lastInstance!;
    const sent = worker.postMessage.mock.calls[0]![0] as {
      request: { id: string; uploadToken: string; recipient: typeof recipient };
    };
    expect(sent.request.id).toBe("req-1");
    expect(sent.request.uploadToken).toBe("token");
    expect(sent.request.recipient).toEqual(recipient);

    act(() => worker.emit({ type: "delivered", id: "upload-1" }));
    await waitFor(() => expect(result.current.phase).toBe("done"));
    expect(result.current.shareLink).toBeNull();
    expect(result.current.uploadId).toBe("upload-1");
    expect(saveUpload).not.toHaveBeenCalled();
  });

  it("sends a note into a request as one file with note metadata", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    const note = `{"v":1,"blocks":[]}${" ".repeat(1005)}`;

    act(() => {
      result.current.upload({
        files: [],
        note,
        request: {
          id: "req-1",
          uploadToken: "token",
          recipient: { suite: 1, publicKey: new Uint8Array(65) },
        },
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    const sent = MockWorker.lastInstance!.postMessage.mock.calls[0]![0] as {
      file: File;
      files?: File[];
      metadata: unknown;
      fileCount: number;
    };
    expect(sent.metadata).toEqual({
      type: "note",
      size: 1024,
      // The base nonce the worker encrypts the stream with, 12 random bytes.
      streamNonce: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/),
    });
    expect(sent.files).toBeUndefined();
    expect(sent.fileCount).toBe(1);
    expect(await sent.file.text()).toBe(note);
  });

  it("tells its caller how an upload ended, also a cancelled one, and marks a submission", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    const request = {
      id: "req-1",
      uploadToken: "token",
      recipient: { suite: 1, publicKey: new Uint8Array(65) },
    };
    const submission = "0123456789abcdef0123456789abcdef";

    const hold = "AbCdEfGhIjKlMnOpQrStUv";
    let done: Promise<UploadResult | null> = Promise.resolve(null);
    act(() => {
      done = result.current.upload({ files: [makeFile()], submission, reserveNext: true, request });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    const sent = MockWorker.lastInstance!.postMessage.mock.calls[0]![0] as {
      metadata: unknown;
      request: Record<string, unknown>;
    };
    expect(sent.metadata).toMatchObject({ type: "single", submission });
    expect(sent.request).toMatchObject({ reserveNext: true, hold: undefined });
    act(() => MockWorker.lastInstance!.emit({ type: "delivered", id: "upload-1", hold }));
    expect(await done).toEqual({ hold });

    let failed: Promise<UploadResult | null> = Promise.resolve({});
    act(() => {
      failed = result.current.upload({ files: [makeFile()], request });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => MockWorker.lastInstance!.emit({ type: "error", message: "full" }));
    expect(await failed).toBeNull();

    // A cancel ends the promise too, so nobody waits for a worker that is gone.
    let cancelled: Promise<UploadResult | null> = Promise.resolve({});
    act(() => {
      cancelled = result.current.upload({ files: [makeFile()], request });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => result.current.cancel());
    expect(await cancelled).toBeNull();
    expect(result.current.phase).toBe("idle");
  });

  it("keeps the timeline of the files while the note of their submission goes out", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    const request = {
      id: "req-1",
      uploadToken: "token",
      recipient: { suite: 1, publicKey: new Uint8Array(65) },
    };
    const submission = "0123456789abcdef0123456789abcdef";
    const hold = "AbCdEfGhIjKlMnOpQrStUv";
    const messages = () => result.current.debugInfo?.events.map((e) => e.message);

    let files: Promise<UploadResult | null> = Promise.resolve(null);
    act(() => {
      files = result.current.upload({
        files: [makeFile()],
        submission,
        reserveNext: true,
        request,
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => MockWorker.lastInstance!.emit({ type: "storage", backend: "filesystem" }));
    act(() => MockWorker.lastInstance!.emit({ type: "delivered", id: "upload-1", hold }));
    await act(async () => {
      await files;
    });
    expect(messages()).toEqual(["Filesystem upload active", "Upload complete"]);

    let note: Promise<UploadResult | null> = Promise.resolve(null);
    act(() => {
      note = result.current.upload({ files: [], note: "{}", submission, hold, request });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => MockWorker.lastInstance!.emit({ type: "error", message: "full" }));
    await act(async () => {
      await note;
    });
    expect(messages()).toEqual(["Filesystem upload active", "Upload complete", "Upload failed"]);

    // Another submission starts a timeline of its own.
    act(() => {
      void result.current.upload({ files: [makeFile()], submission: "f".repeat(32), request });
    });
    await waitFor(() => expect(messages()).toEqual([]));
  });

  it("ends the timeline of a failed upload with the reason", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    act(() => {
      void result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => MockWorker.lastInstance!.emit({ type: "error", message: "Origin not allowed" }));
    await waitFor(() => expect(result.current.phase).toBe("error"));
    expect(result.current.debugInfo?.events.at(-1)).toMatchObject({
      message: "Upload failed",
      detail: "Origin not allowed",
      failed: true,
    });
  });

  it("starts no worker when the upload was cancelled while its files were read", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    let readable: () => void = () => {};
    const file = makeFile();
    vi.spyOn(file, "slice").mockReturnValue({
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => (readable = () => resolve(new ArrayBuffer(1)))),
    } as unknown as Blob);
    let pending: Promise<UploadResult | null> = Promise.resolve({});
    act(() => {
      pending = result.current.upload({
        files: [file],
        request: {
          id: "req-1",
          uploadToken: "token",
          recipient: { suite: 1, publicKey: new Uint8Array(65) },
        },
      });
    });
    act(() => result.current.cancel());
    readable();
    expect(await pending).toBeNull();
    expect(MockWorker.lastInstance).toBeNull();
    expect(result.current.phase).toBe("idle");
  });

  it("ends the session of a cancelled upload into a request on the server", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    act(() => {
      result.current.upload({
        files: [makeFile()],
        request: {
          id: "req-1",
          uploadToken: "token",
          recipient: { suite: 1, publicKey: new Uint8Array(65) },
        },
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    act(() => MockWorker.lastInstance!.emit({ type: "session", id: "up-1" }));
    act(() => result.current.cancel());
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/request\/req-1\/upload\/up-1$/),
      {
        method: "DELETE",
      },
    );
  });

  it("starts in idle state", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    expect(result.current.phase).toBe("idle");
    expect(result.current.progress).toBe(0);
    expect(result.current.shareLink).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("reset() returns to idle state", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    // Start an upload so state changes, then reset
    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    act(() => {
      result.current.reset();
    });

    expect(result.current.phase).toBe("idle");
    expect(result.current.progress).toBe(0);
    expect(result.current.shareLink).toBeNull();
  });

  it("cancel() returns to idle state", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    act(() => {
      result.current.cancel();
    });

    expect(result.current.phase).toBe("idle");
    expect(result.current.shareLink).toBeNull();
  });

  it("completes upload when Worker emits done message", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });

    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({
        type: "done",
        id: "file-123",
        ownerToken: "owner-tok",
        effectiveSecret: "sec64",
      });
    });

    await waitFor(() => expect(result.current.phase).toBe("done"));
    expect(result.current.shareLink).toContain("/file/file-123");
    expect(result.current.progress).toBe(100);
  });

  it("sets phase=error when Worker emits error message", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });

    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "error", message: "encryption failed" });
    });

    await waitFor(() => expect(result.current.phase).toBe("error"));
    expect(result.current.error).toBe("encryption failed");
  });

  it("Datei nicht lesbar → error='fileNotReadable'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    const badFile = makeFile("bad.txt");
    Object.defineProperty(badFile, "slice", {
      value: () => {
        throw new Error("read error");
      },
      writable: true,
      configurable: true,
    });

    await act(async () => {
      await result.current.upload({
        files: [badFile],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });

    expect(result.current.phase).toBe("error");
    expect(result.current.error).toBe("fileNotReadable");
  });

  it("starts an upload of several files at once, the zip written while it uploads", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile("a.txt"), makeFile("b.txt")],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });

    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());
    expect(result.current.phase).toBe("uploading");
    const sent = MockWorker.lastInstance!.postMessage.mock.calls[0]![0] as {
      metadata: { type: string; files: unknown[]; archiveSize: number };
    };
    expect(sent.metadata.type).toBe("archive");
    expect(sent.metadata.files).toHaveLength(2);
    expect(sent.metadata.archiveSize).toBeGreaterThan(0);
    expect(
      result.current.debugInfo?.events.some(
        (e) => e.message === "Zip of 2 files, written while uploading",
      ),
    ).toBe(true);
  });

  it("stops before the worker when the names are too long together for the server", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());
    const files = Array.from({ length: 200 }, (_, i) => makeFile(`${i}-${"日".repeat(250)}`));

    await act(async () => {
      await result.current.upload({ files, maxDownloads: 1, expireSec: 3600, password: "" });
    });

    expect(result.current.phase).toBe("error");
    expect(result.current.error).toBe("fileListTooLong");
    expect(MockWorker.lastInstance).toBeNull();
  });

  it("Worker 'phase'-Message → Zustandswechsel zu 'uploading'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "phase", phase: "uploading" });
    });

    expect(result.current.phase).toBe("uploading");
    expect(result.current.progress).toBe(0);
    expect(result.current.speed).toBeNull();
  });

  it("Worker 'progress'-Message mit Speed-Berechnung (≥500ms)", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });

    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    // lastTime = performance.now() = 0 (fake clock); advance so elapsed >= 0.5s
    vi.advanceTimersByTime(600);

    act(() => {
      worker.emit({ type: "progress", loaded: 500, total: 1000 });
    });

    expect(result.current.progress).toBe(50);
    expect(result.current.speed).not.toBeNull();
    expect(result.current.speed).toMatch(/\/s$/);
  });

  it("Worker onerror → phase='error'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emitError("Worker crashed");
    });

    await waitFor(() => expect(result.current.phase).toBe("error"));
    expect(result.current.error).toBe("Worker crashed");
  });

  it("Upload mit averageSpeed-Berechnung nach Abschluss", async () => {
    let fakeNow = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (fakeNow += 1000));

    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;

    act(() => {
      worker.emit({ type: "phase", phase: "uploading" });
    });
    act(() => {
      worker.emit({ type: "progress", loaded: 5000, total: 5000 });
    });
    act(() => {
      worker.emit({ type: "done", id: "file-abc", ownerToken: "tok", effectiveSecret: "sec" });
    });

    await waitFor(() => expect(result.current.phase).toBe("done"));
    expect(result.current.averageSpeed).not.toBeNull();
    expect(result.current.averageSpeed).toMatch(/\/s$/);
  });

  it("Worker 'transport'-Message (WebSocket, kein Fallback) \u2192 debugInfo aktualisiert", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "transport", transport: "ws", fallback: false });
    });

    expect(result.current.debugInfo?.transport).toBe("ws");
    expect(result.current.debugInfo?.fallback).toBe(false);
    expect(
      result.current.debugInfo?.events.some((e) => e.message === "WebSocket transport active"),
    ).toBe(true);
  });

  it("Worker 'transport'-Message (HTTP-Fallback) \u2192 debugInfo aktualisiert", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "transport", transport: "http", fallback: true });
    });

    expect(result.current.debugInfo?.transport).toBe("http");
    expect(result.current.debugInfo?.fallback).toBe(true);
    expect(result.current.debugInfo?.events.some((e) => e.message.includes("HTTP fallback"))).toBe(
      true,
    );
  });

  it("Worker 'transport'-Message (HTTP-Chunks, kein Fallback) → 'HTTP chunks transport active'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "transport", transport: "http", fallback: false });
    });

    expect(result.current.debugInfo?.transport).toBe("http");
    expect(result.current.debugInfo?.fallback).toBe(false);
    expect(
      result.current.debugInfo?.events.some((e) => e.message === "HTTP chunks transport active"),
    ).toBe(true);
  });

  it("Datei ohne MIME-Typ → fällt auf 'application/octet-stream' zurück", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    const noMimeFile = new File(["hello"], "test.bin", { type: "" });

    act(() => {
      result.current.upload({
        files: [noMimeFile],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    expect(MockWorker.lastInstance!.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          mimeType: "application/octet-stream",
        }),
      }),
      expect.any(Array),
    );
  });

  it("Worker 'phase'-Message 'saving-meta' → uploadStartTime nicht gesetzt", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "phase", phase: "saving-meta" });
    });

    expect(result.current.phase).toBe("saving-meta");
  });

  it("Upload abgeschlossen ohne vorherige 'uploading'-Phase → averageSpeed=null", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "done", id: "file-xyz", ownerToken: "tok", effectiveSecret: "sec" });
    });

    await waitFor(() => expect(result.current.phase).toBe("done"));
    expect(result.current.averageSpeed).toBeNull();
    expect(result.current.debugInfo?.events.some((e) => e.message === "Upload complete")).toBe(
      true,
    );
  });

  it("Catch: Non-Error-Wert geworfen → error='Upload failed'", async () => {
    const cryptoMod = await import("@skysend/crypto");
    vi.mocked(cryptoMod.generateSecret).mockImplementationOnce(() => {
      throw "string error";
    });

    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    await act(async () => {
      await result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });

    expect(result.current.phase).toBe("error");
    expect(result.current.error).toBe("Upload failed");
  });

  it("Worker 'storage' mit backend='s3' → debugInfo enthält 'S3 upload active'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "storage", backend: "s3" });
    });

    expect(result.current.debugInfo?.events.some((e) => e.message === "S3 upload active")).toBe(
      true,
    );
    expect(result.current.debugInfo?.storage).toBe("s3");
  });

  it("Worker 'storage' mit backend='filesystem' → debugInfo enthält 'Filesystem upload active'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "storage", backend: "filesystem" });
    });

    expect(
      result.current.debugInfo?.events.some((e) => e.message === "Filesystem upload active"),
    ).toBe(true);
    expect(result.current.debugInfo?.storage).toBe("filesystem");
  });

  it("Worker 'progress'-Message mit < 500ms → Speed bleibt null", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });

    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    // Do NOT advance timers - elapsed < 0.5s
    act(() => {
      worker.emit({ type: "progress", loaded: 300, total: 1000 });
    });

    expect(result.current.progress).toBe(30);
    expect(result.current.speed).toBeNull();
  });

  it("Worker onerror mit leerem Message → error='Worker error'", async () => {
    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emitError("");
    });

    await waitFor(() => expect(result.current.phase).toBe("error"));
    expect(result.current.error).toBe("Worker error");
  });

  it("averageSpeed=null wenn performance.now() immer denselben Wert zurückgibt (totalSec=0)", async () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);

    const { useUpload } = await import("../../src/hooks/useUpload.js");
    const { result } = renderHook(() => useUpload());

    act(() => {
      result.current.upload({
        files: [makeFile()],
        maxDownloads: 1,
        expireSec: 3600,
        password: "",
      });
    });
    await waitFor(() => expect(MockWorker.lastInstance).not.toBeNull());

    const worker = MockWorker.lastInstance!;
    act(() => {
      worker.emit({ type: "phase", phase: "uploading" });
    });
    act(() => {
      worker.emit({ type: "progress", loaded: 500, total: 1000 });
    });
    act(() => {
      worker.emit({ type: "done", id: "file-ts0", ownerToken: "tok", effectiveSecret: "sec" });
    });

    await waitFor(() => expect(result.current.phase).toBe("done"));
    expect(result.current.averageSpeed).toBeNull();
  });
});
