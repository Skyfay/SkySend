import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { fetchConfig, parseServerConfig, type ServerConfig } from "@/lib/api";
import { accentCss, deriveAccent } from "@/lib/accent";

interface ServerConfigContextValue {
  config: ServerConfig | null;
  loading: boolean;
  error: string | null;
}

const ServerConfigContext = createContext<ServerConfigContextValue>({
  config: null,
  loading: true,
  error: null,
});

/** Id of the JSON block the server fills in index.html, and of the injected accent style. */
const EMBEDDED_CONFIG_ID = "skysend-config";
const ACCENT_STYLE_ID = "skysend-accent";

/**
 * The config the server wrote into index.html. Null in development, where Vite serves the page
 * with the placeholder left in, and for anything the schema does not accept.
 */
function readEmbeddedConfig(): ServerConfig | null {
  const text = document.getElementById(EMBEDDED_CONFIG_ID)?.textContent;
  if (!text) return null;
  try {
    return parseServerConfig(JSON.parse(text));
  } catch {
    // The placeholder itself, which is no JSON.
    return null;
  }
}

/** Applies what of the branding lives outside React: the accent shades and the favicon. */
function applyBranding(cfg: ServerConfig) {
  // Derive every accent shade from the custom color. Without one, index.css
  // already carries the shades of SkySend green.
  if (cfg.customColor) {
    let style = document.getElementById(ACCENT_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = ACCENT_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = accentCss(deriveAccent(cfg.customColor));
  }

  // The server already writes the custom logo into index.html, this covers the dev server.
  if (cfg.customLogo) {
    const link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    if (link) link.href = cfg.customLogo;
  }
}

export function ServerConfigProvider({ children }: { children: ReactNode }) {
  // With the config from index.html the first render already shows the instance's own
  // branding. Fetched afterwards, the built-in one flashed up on every reload.
  const [embedded] = useState(readEmbeddedConfig);
  const [config, setConfig] = useState<ServerConfig | null>(embedded);
  const [loading, setLoading] = useState(!embedded);
  const [error, setError] = useState<string | null>(null);

  // The theme and the default color scheme need nothing here: the server writes
  // both into index.html, and public/theme-init.js applies them before the first paint.
  // A layout effect runs before the browser paints, so the accent never shows green first.
  useLayoutEffect(() => {
    if (config) applyBranding(config);
  }, [config]);

  useEffect(() => {
    // The embedded config was made for this very page load, a fetch would add nothing.
    if (embedded) return;
    let cancelled = false;

    fetchConfig()
      .then((cfg) => {
        if (!cancelled) {
          setConfig(cfg);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load config");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [embedded]);

  return (
    <ServerConfigContext.Provider value={{ config, loading, error }}>
      {children}
    </ServerConfigContext.Provider>
  );
}

export function useServerConfig() {
  return useContext(ServerConfigContext);
}
