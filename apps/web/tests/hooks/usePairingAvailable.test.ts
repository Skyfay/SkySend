// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pairEnabled: true, supported: true }));

vi.mock("@/hooks/useServerConfig", () => ({
  useServerConfig: () => ({ config: { pairEnabled: state.pairEnabled } }),
}));
vi.mock("@skysend/transfer", () => ({
  pairingSupported: () => Promise.resolve(state.supported),
}));

async function fresh() {
  vi.resetModules();
  return (await import("@/hooks/usePairingAvailable")).usePairingAvailable;
}

describe("usePairingAvailable", () => {
  beforeEach(() => {
    state.pairEnabled = true;
    state.supported = true;
  });

  it("offers pairing when the server reports it and the browser has X25519", async () => {
    const hook = await fresh();
    const { result } = renderHook(() => hook());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("hides pairing in a browser without X25519", async () => {
    state.supported = false;
    const hook = await fresh();
    const { result } = renderHook(() => hook());
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current).toBe(false);
  });

  it("hides pairing when the server does not offer it", async () => {
    state.pairEnabled = false;
    const hook = await fresh();
    const { result } = renderHook(() => hook());
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current).toBe(false);
  });
});
