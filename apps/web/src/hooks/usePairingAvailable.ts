import { useEffect, useState } from "react";
import { pairingSupported } from "@skysend/transfer";
import { useServerConfig } from "@/hooks/useServerConfig";

/** Checked once per page: whether this browser has X25519 in Web Crypto. */
let supported: Promise<boolean> | null = null;

/**
 * Whether pairing can be offered here: the server reports it and this browser can run the
 * handshake. Until the check is done, nothing is shown.
 */
export function usePairingAvailable(): boolean {
  const { config } = useServerConfig();
  const [ok, setOk] = useState(false);
  const enabled = config?.pairEnabled === true;

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    supported ??= pairingSupported();
    void supported.then((value) => {
      if (alive) setOk(value);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  return enabled && ok;
}
