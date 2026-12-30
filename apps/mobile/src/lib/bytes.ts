/** Helpers without anything of the platform in them, so they are tested in Node. */

/** Thrown when the person stops a transfer. */
export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
  }
}

/** The pieces of one chunk as one array, since React Native makes no Blob from bytes. */
export function joinParts(parts: Uint8Array[], size: number): Uint8Array {
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

/** The same stream, failing with a CancelledError at its next read once `signal` aborts. */
export function abortable(
  source: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (signal.aborted) {
          void reader.cancel().catch(() => {});
          throw new CancelledError();
        }
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
}

/** The name of a zip of several files, with the day so several of them stay apart. */
export function zipName(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `skysend-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.zip`;
}

/** Bytes per second over the last seconds, so the number follows the network but does not jump. */
export function createSpeedMeter(windowMs = 4000) {
  const samples: Array<{ at: number; bytes: number }> = [];
  return (bytes: number, at: number): number => {
    samples.push({ at, bytes });
    while (samples.length > 2 && at - samples[0]!.at > windowMs) samples.shift();
    const first = samples[0]!;
    return at > first.at ? ((bytes - first.bytes) * 1000) / (at - first.at) : 0;
  };
}

/** How long someone waits for a server before the app offers another one. */
export const CONNECT_MS = 5000;

/** Gives up on an answer that does not come. */
export function withTimeout<T>(work: Promise<T>, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The server timed out")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
