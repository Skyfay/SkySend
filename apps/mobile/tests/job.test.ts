import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Alert: { alert: () => {} } }));
vi.mock("expo-haptics", () => ({}));
vi.mock("expo-keep-awake", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("@/lib/background", () => ({}));
vi.mock("@/lib/preview", () => ({}));
vi.mock("@/lib/network", () => ({}));
vi.mock("@/lib/problems", () => ({}));
vi.mock("@/lib/quota", () => ({}));
vi.mock("@/lib/transfer", () => ({}));

import { job, type Job } from "@/lib/job";
import { links, type SavedLink } from "@/lib/links";
import { received, type Received } from "@/lib/received";

const link = (id: string) => ({ id }) as SavedLink;
const item = (id: string): Received => ({ id, files: [], size: 1 });
const transfer = (change: Partial<Job>): Job => ({
  kind: "send",
  title: "report.pdf",
  phase: "done",
  loaded: 1,
  total: 1,
  speed: 0,
  ...change,
});

describe("the tile of a transfer", () => {
  beforeEach(() => {
    links.set([link("b"), link("a")]);
    received.set([item("2"), item("1")]);
  });

  it("goes away with its link, not with another one", () => {
    job.set(transfer({ link: link("a") }));
    links.set([link("a")]);
    expect(job.get()).not.toBeNull();
    links.set([]);
    expect(job.get()).toBeNull();
  });

  it("goes away with its download", () => {
    job.set(transfer({ kind: "receive", received: item("1") }));
    received.set([item("1")]);
    expect(job.get()).not.toBeNull();
    received.set([]);
    expect(job.get()).toBeNull();
  });

  it("stays while the transfer runs", () => {
    job.set(transfer({ phase: "moving" }));
    links.set([]);
    received.set([]);
    expect(job.get()?.phase).toBe("moving");
  });
});
