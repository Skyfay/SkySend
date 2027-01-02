import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { totalmem } from "node:os";
import { z } from "zod";
import { isPreviewImage } from "./index-html.js";
import { trustedProxyList } from "./trusted-proxies.js";

/**
 * Parse a human-readable byte size string (e.g., "2GB", "500MB") into bytes.
 * Supports: B, KB, MB, GB.
 */
function parseByteSize(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB)$/i.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid byte size: "${value}". Use format like "2GB", "500MB".`);
  }
  const num = parseFloat(match[1]!);
  const unit = match[2]!.toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
  };
  return Math.floor(num * multipliers[unit]!);
}

const MB = 1024 * 1024;

/**
 * The default of a memory budget like S3_MEMORY_LIMIT: a quarter of the memory this process may
 * use, at most 256MB and at least 16MB. In a container that is its memory limit, which
 * `os.totalmem()` does not see, otherwise the RAM of the machine, and 256MB when neither is known.
 * More only helps an instance with very many uploads at once, which can set it.
 */
export function defaultMemoryBudget(
  constrained: number | undefined = process.constrainedMemory?.(),
  total: number = totalmem(),
): number {
  // Without a limit, Node reports 0 or a number beyond the RAM of the machine.
  const limited = constrained !== undefined && constrained > 0 && constrained < total;
  const available = limited ? constrained : total;
  if (!(available > 0)) return 256 * MB;
  return Math.min(256 * MB, Math.max(16 * MB, Math.floor(available / 4)));
}

/** A byte size whose default is defaultMemoryBudget(), with a lower bound. */
function memoryBudget(name: string, min: number, minText: string) {
  return z
    .string()
    .optional()
    .transform((v) => (v === undefined ? defaultMemoryBudget() : parseByteSize(v)))
    .pipe(z.number().int().min(min, `${name} must be at least ${minText}`));
}

/** Comma-separated list of positive integers. */
const commaSeparatedInts = z
  .string()
  .transform((s) => s.split(",").map((v) => parseInt(v.trim(), 10)))
  .pipe(z.array(z.number().int().positive()).min(1));

/** The longest duration a setting may hold, 100 years. A longer one would not make a valid date. */
const MAX_DURATION_SEC = 3_153_600_000;

/** Comma-separated list of durations in seconds, each at most MAX_DURATION_SEC. */
const commaSeparatedDurations = commaSeparatedInts.refine(
  (list) => list.every((seconds) => seconds <= MAX_DURATION_SEC),
  { message: `Each duration must be at most ${MAX_DURATION_SEC} seconds (100 years)` },
);

/** Comma-separated list of non-negative integers (allows 0). */
const commaSeparatedNonNegativeInts = z
  .string()
  .transform((s) => s.split(",").map((v) => parseInt(v.trim(), 10)))
  .pipe(z.array(z.number().int().nonnegative()).min(1));

// A leading "//" is a protocol-relative URL pointing at a foreign origin. It
// would slip past the CSP img-src handling, which only widens for "https?://".
const imageUrlOrPath = z
  .string()
  .refine(
    (v) => /^https?:\/\//.test(v) || /^\/(?!\/)/.test(v),
    "Must be a URL (https://...) or an absolute path (/branding/logo.svg)",
  );

const configSchema = z.object({
  PORT: z
    .string()
    .default("3000")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(65535)),

  HOST: z.string().default("0.0.0.0"),

  BASE_URL: z
    .string()
    .min(1, "BASE_URL is required (e.g. https://send.example.com)")
    .url("BASE_URL must be a valid URL (e.g. https://send.example.com)")
    .transform((v) => v.replace(/\/+$/, "")),

  CORS_ORIGINS: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()) : [])),

  DATA_DIR: z.string().default("./data"),

  // --- File-specific configuration ---

  FILE_MAX_SIZE: z
    .string()
    .default("2GB")
    .transform((v) => parseByteSize(v))
    .pipe(z.number().positive()),

  FILE_EXPIRE_OPTIONS_SEC: commaSeparatedDurations.default(() => [300, 3600, 86400, 604800]),

  FILE_DEFAULT_EXPIRE_SEC: z
    .string()
    .default("86400")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  FILE_DOWNLOAD_OPTIONS: commaSeparatedInts.default(() => [1, 2, 3, 4, 5, 10, 20, 50, 100]),

  FILE_DEFAULT_DOWNLOAD: z
    .string()
    .default("1")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  FILE_MAX_FILES_PER_UPLOAD: z
    .string()
    .default("200")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  FILE_UPLOAD_QUOTA_BYTES: z
    .string()
    .default("0")
    .transform((v) => {
      // Support both raw numbers and human-readable sizes
      if (/^\d+$/.test(v.trim())) return parseInt(v, 10);
      return parseByteSize(v);
    })
    .pipe(z.number().int().min(0)),

  FILE_UPLOAD_QUOTA_WINDOW: z
    .string()
    .default("86400")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  FILE_UPLOAD_CONCURRENT_CHUNKS: z
    .string()
    .default("3")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(20, "FILE_UPLOAD_CONCURRENT_CHUNKS must be between 1 and 20")),

  FILE_UPLOAD_SPEED_LIMIT: z
    .string()
    .default("0")
    .transform((v) => {
      const trimmed = v.trim();
      if (trimmed === "0" || trimmed === "") return 0;
      if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
      return parseByteSize(trimmed);
    })
    .pipe(z.number().int().min(0)),

  FILE_UPLOAD_WS: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  FILE_UPLOAD_WS_MAX_BUFFER: z
    .string()
    .default("16MB")
    .transform((v) => parseByteSize(v))
    .pipe(z.number().int().min(1024 * 1024, "FILE_UPLOAD_WS_MAX_BUFFER must be at least 1MB")),

  /**
   * Most bytes all WebSocket uploads together, normal ones and those into a file request, hold
   * in buffers on their way to storage. A session over it pauses its socket until writes free
   * room, so many uploads at once slow down instead of running the server out of memory.
   */
  FILE_UPLOAD_WS_MEMORY_LIMIT: memoryBudget("FILE_UPLOAD_WS_MEMORY_LIMIT", MB, "1MB"),

  // --- Note-specific configuration ---

  NOTE_MAX_SIZE: z
    .string()
    .default("1MB")
    .transform((v) => parseByteSize(v))
    .pipe(z.number().positive()),

  /** Most bytes of notes one sender may store per window, apart from files. 0 turns it off. */
  NOTE_UPLOAD_QUOTA_BYTES: z
    .string()
    .default("0")
    .transform((v) => (/^\d+$/.test(v.trim()) ? parseInt(v, 10) : parseByteSize(v)))
    .pipe(z.number().int().min(0)),

  NOTE_UPLOAD_QUOTA_WINDOW: z
    .string()
    .default("86400")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /**
   * Most bytes all notes together may take in the database. Notes do not count against
   * STORAGE_MAX_SIZE, which is about the storage backend. 0 turns the limit off.
   */
  NOTE_STORAGE_MAX_SIZE: z
    .string()
    .default("10GB")
    .transform((v) => (/^\d+$/.test(v.trim()) ? parseInt(v, 10) : parseByteSize(v)))
    .pipe(z.number().int().min(0)),

  NOTE_EXPIRE_OPTIONS_SEC: commaSeparatedDurations.default(() => [300, 3600, 86400, 604800]),

  NOTE_DEFAULT_EXPIRE_SEC: z
    .string()
    .default("86400")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  NOTE_VIEW_OPTIONS: commaSeparatedNonNegativeInts.default(() => [0, 1, 2, 3, 5, 10, 20, 50, 100]),

  NOTE_DEFAULT_VIEWS: z
    .string()
    .default("0")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().nonnegative()),

  // --- File request configuration ---

  /** How long a file request accepts uploads, as options for the requester. */
  FILE_REQUEST_EXPIRE_OPTIONS_SEC: commaSeparatedDurations.default(() => [86400, 259200, 604800]),

  FILE_REQUEST_DEFAULT_EXPIRE_SEC: z
    .string()
    .default("259200")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /**
   * How many uploads a request takes, as options for the requester. A request for files and
   * a note counts submissions with them, and each submission takes two uploads.
   */
  FILE_REQUEST_UPLOAD_OPTIONS: commaSeparatedInts
    .refine((list) => list.every((count) => count <= 1000), {
      message: "Each option must be at most 1000",
    })
    .default(() => [1, 2, 3, 5, 10, 20, 50, 100]),

  FILE_REQUEST_DEFAULT_UPLOADS: z
    .string()
    .default("10")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /** Most bytes one upload into a request may have. Unset means FILE_MAX_SIZE. */
  FILE_REQUEST_MAX_SIZE: z
    .string()
    .optional()
    .transform((v) => (v ? parseByteSize(v) : undefined))
    .pipe(z.number().positive().optional()),

  /** How long an upload stays after it arrived. */
  FILE_REQUEST_RETENTION_SEC: z
    .string()
    .default("604800")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive().max(MAX_DURATION_SEC)),

  /** How often the requester can download each upload of a request, as options for the requester. */
  FILE_REQUEST_DOWNLOAD_OPTIONS: commaSeparatedInts
    .refine((list) => list.every((count) => count <= 100), {
      message: "Each option must be at most 100",
    })
    .default(() => [1, 2, 3, 5, 10, 20]),

  FILE_REQUEST_DEFAULT_DOWNLOADS: z
    .string()
    .default("5")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /** New requests per day and person, counted by OIDC user or IP. 0 turns the limit off. */
  FILE_REQUEST_DAILY_LIMIT: z
    .string()
    .default("0")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(0)),

  /**
   * What this instance does with file requests encrypted with P-256, which every request was
   * before the hybrid with ML-KEM. `accept` takes new ones too, which only a page loaded before
   * the update still makes. `existing` opens what is there and refuses new ones. `off` opens
   * none any more, neither for senders nor in the inbox. Deleting them always works.
   */
  FILE_REQUEST_P256: z.enum(["accept", "existing", "off"]).default("accept"),

  // --- General configuration ---

  ENABLED_SERVICES: z
    .string()
    .default("file,note,request")
    .transform((s) =>
      s
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .filter((v) => v === "file" || v === "note" || v === "request"),
    )
    .pipe(
      z
        .array(z.enum(["file", "note", "request"]))
        .min(1, "ENABLED_SERVICES must contain at least one of: file, note, request"),
    ),

  /**
   * Device pairing: send a share link to another device by typing a short code (issue #132).
   * On unless set to false. Its own variable and its own config field, never a value of
   * ENABLED_SERVICES, which released CLI clients refuse when it holds anything new.
   */
  PAIRING_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  /**
   * Digits of the channel number in a pairing code, 2 to 5. Every code of the instance has the
   * same length. 3 allows about 800 pairings at once, 2 about 80 with shorter codes.
   */
  PAIRING_CHANNEL_DIGITS: z
    .string()
    .default("3")
    .transform((v) => Number(v))
    .pipe(
      z
        .number()
        .int()
        .min(2, "PAIRING_CHANNEL_DIGITS must be 2, 3, 4 or 5")
        .max(5, "PAIRING_CHANNEL_DIGITS must be 2, 3, 4 or 5"),
    ),

  CLEANUP_INTERVAL: z
    .string()
    .default("60")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  CUSTOM_TITLE: z.string().default("SkySend"),

  RATE_LIMIT_WINDOW: z
    .string()
    .default("60000")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  RATE_LIMIT_MAX: z
    .string()
    .default("60")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /** Maximum failed password attempts before a resource is locked. */
  PASSWORD_MAX_ATTEMPTS: z
    .string()
    .default("10")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  /** How long (ms) a resource stays locked after too many failed attempts. Default: 15 minutes. */
  PASSWORD_LOCKOUT_MS: z
    .string()
    .default("900000")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),

  UPLOADS_DIR: z.string().optional(),

  BRANDING_DIR: z.string().optional(),

  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  // Who may set the client address through X-Forwarded-For and X-Real-IP. Unset means the
  // private networks of DEFAULT_TRUSTED_PROXIES. Checked here so a typo stops the start.
  TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined))
    .superRefine((list, ctx) => {
      if (!list) return;
      try {
        trustedProxyList(list);
      } catch (err) {
        ctx.addIssue({ code: "custom", message: err instanceof Error ? err.message : String(err) });
      }
    }),

  CUSTOM_COLOR: z
    .string()
    .regex(/^#?[0-9a-fA-F]{6}$/, "Must be a 6-digit hex color, e.g. 46c89d or #46c89d")
    .transform((v) => (v.startsWith("#") ? v : `#${v}`))
    .optional(),

  CUSTOM_LOGO: imageUrlOrPath.optional(),

  // Fetched by messenger apps and social network crawlers, never by the browser,
  // so it does not touch the CSP.
  CUSTOM_OG_IMAGE: imageUrlOrPath.optional(),

  /** "banner" shows the preview image large above the text on X and Discord. */
  CUSTOM_OG_IMAGE_STYLE: z
    .enum(["logo", "banner"])
    .default("logo"),

  CUSTOM_PRIVACY: z
    .string()
    .url("Must be a valid URL (https://...)")
    .optional(),

  CUSTOM_LEGAL: z
    .string()
    .url("Must be a valid URL (https://...)")
    .optional(),

  CUSTOM_LINK_URL: z
    .string()
    .url("Must be a valid URL (https://...)")
    .optional(),

  CUSTOM_LINK_NAME: z.string().max(50).optional(),

  CUSTOM_REPORT_URL: z
    .string()
    .url("Must be a valid URL (https://...)")
    .optional(),

  /**
   * Offer the iPhone app in Safari through Apple's Smart App Banner. On unless set to false. The
   * server only writes the tag, Safari itself loads what the banner shows.
   */
  CUSTOM_IOS_APP_BANNER: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  /**
   * Offer to open a link in the mobile app, on the page of a file or note and only on phones and
   * tablets. On unless set to false.
   */
  CUSTOM_APP_BUTTON: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  // --- UI defaults ---

  // Since v3 DEFAULT_THEME picks the visual theme. Its old values moved to
  // DEFAULT_COLOR_SCHEME, so an instance that still sets one of them is told where to.
  DEFAULT_THEME: z
    .enum(["aurora", "midnight", "graphite"], {
      error: (issue) =>
        typeof issue.input === "string" && ["dark", "light", "system"].includes(issue.input)
          ? `DEFAULT_THEME=${issue.input} is a color scheme. Since v3 DEFAULT_THEME picks the theme `
            + `(aurora, midnight or graphite). Set DEFAULT_COLOR_SCHEME=${issue.input} instead.`
          : undefined,
    })
    .default("graphite"),

  DEFAULT_COLOR_SCHEME: z
    .enum(["dark", "light", "system"])
    .default("system"),

  // "note" opens the note tab on its block cards. A block type opens it with that block
  // already added, which also keeps the values from before v3 working.
  DEFAULT_TAB: z
    .enum(["file", "note", "text", "password", "code", "sshkey"])
    .default("file"),

  FORCE_FILE_PASSWORD: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  FORCE_NOTE_PASSWORD: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  FORCE_REQUEST_PASSWORD: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  // --- Storage backend configuration ---

  STORAGE_BACKEND: z
    .enum(["filesystem", "s3"])
    .default("filesystem"),

  /**
   * Most bytes the files of this instance may take together, normal uploads and uploads into
   * a file request alike. 0 turns the limit off. It caps SkySend only and reserves nothing.
   */
  STORAGE_MAX_SIZE: z
    .string()
    .default("0")
    .transform((v) => (/^\d+$/.test(v.trim()) ? parseInt(v, 10) : parseByteSize(v)))
    .pipe(z.number().int().min(0)),

  // --- S3 configuration (only when STORAGE_BACKEND=s3) ---

  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().url("S3_ENDPOINT must be a valid URL").optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),

  S3_FORCE_PATH_STYLE: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  /**
   * Seconds a presigned download URL stays valid. The URL works any number of times within this
   * window, so it stays short and has a ceiling (GHSA-ghcm-gq78-wggw).
   */
  S3_PRESIGNED_EXPIRY: z
    .string()
    .default("60")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(900, "S3_PRESIGNED_EXPIRY must be between 1 and 900 seconds")),

  S3_PART_SIZE: z
    .string()
    .default("8MB")
    .transform((v) => parseByteSize(v))
    .pipe(z.number().int().min(5 * 1024 * 1024, "S3_PART_SIZE must be at least 5MB (S3 minimum)").max(5 * 1024 * 1024 * 1024, "S3_PART_SIZE must be at most 5GB")),

  S3_CONCURRENCY: z
    .string()
    .default("8")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(16, "S3_CONCURRENCY must be between 1 and 16")),

  /** Most bytes all uploads to S3 together hold in parts on their way to the bucket. */
  S3_MEMORY_LIMIT: memoryBudget("S3_MEMORY_LIMIT", 5 * MB, "5MB"),

  // --- OIDC authentication (optional) ---

  /** Which provider preset to use. Defaults to "generic" when OIDC is active. */
  OIDC_PROVIDER: z
    .enum(["generic", "pocketid", "authentik", "keycloak"])
    .default("generic"),

  /** OIDC issuer URL (e.g. https://auth.example.com/realms/myrealm). Required when OIDC is active. */
  OIDC_ISSUER: z.string().url("OIDC_ISSUER must be a valid URL").optional(),

  /** Allow the issuer to be insecure (non-HTTPS) for testing and local development. */
  OIDC_ALLOW_INSECURE_ISSUER: z
    .string()
    .default("false")
    .transform((v) => v.toLowerCase() === "true"),

  /** OIDC client ID registered at the provider. Required when OIDC is active. */
  OIDC_CLIENT_ID: z.string().optional(),

  /** OIDC client secret. Required when OIDC is active. */
  OIDC_CLIENT_SECRET: z.string().optional(),

  /** Override the redirect URI. Defaults to ${BASE_URL}/auth/callback. */
  OIDC_REDIRECT_URI: z.string().url("OIDC_REDIRECT_URI must be a valid URL").optional(),

  /** Space-separated scopes. Defaults to "openid profile email". */
  OIDC_SCOPES: z.string().default("openid profile email"),

  /** Comma-separated verified email addresses permitted to sign in. Empty allows all. */
  OIDC_ALLOWED_EMAILS: z.string().default("").transform((value) =>
    value.split(",").map((email) => email.trim().toLowerCase()).filter(Boolean)),

  /** Optional OIDC authorization prompt, e.g. select_account for Google. */
  OIDC_AUTHORIZATION_PROMPT: z.enum(["login", "consent", "select_account"]).optional(),

  /** Protect file uploads behind OIDC when active. Default: true. */
  OIDC_PROTECT_FILES: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  /** Protect note creation behind OIDC when active. Default: true. */
  OIDC_PROTECT_NOTES: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),

  /**
   * Protect creating file requests behind OIDC when active. Unset, it follows
   * OIDC_PROTECT_FILES and OIDC_PROTECT_NOTES: protected when either one is.
   */
  OIDC_PROTECT_REQUESTS: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v.toLowerCase() !== "false")),

  /**
   * Secret used to sign session JWT cookies. Must be at least 32 characters.
   * Required when OIDC is active.
   */
  OIDC_SESSION_SECRET: z.string().optional(),

  /** Session duration in seconds. Default: 86400 (24 hours). */
  OIDC_SESSION_DURATION: z
    .string()
    .default("86400")
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().positive()),
});

type RawConfig = z.infer<typeof configSchema>;
export type Config = Omit<
  RawConfig,
  "UPLOADS_DIR" | "BRANDING_DIR" | "FILE_REQUEST_MAX_SIZE" | "OIDC_PROTECT_REQUESTS"
> & {
  UPLOADS_DIR: string;
  /** Most bytes one upload into a request may have, FILE_MAX_SIZE unless set. */
  FILE_REQUEST_MAX_SIZE: number;
  /** Directory whose contents are served under /branding/ (custom logo etc.). */
  BRANDING_DIR: string;
  /** Whether creating a file request needs the login, inherited from the other two unless set. */
  OIDC_PROTECT_REQUESTS: boolean;
  /** True when OIDC is fully configured (OIDC_ISSUER + OIDC_CLIENT_ID + OIDC_CLIENT_SECRET + OIDC_SESSION_SECRET are all set). */
  OIDC_ENABLED: boolean;
};

let _config: Config | undefined;

/**
 * Load and validate configuration from environment variables.
 * The result is cached after the first call.
 */
export function loadConfig(): Config {
  if (_config) return _config;
  // Strip empty strings from env - treat them as unset so defaults apply
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    env[key] = value === "" ? undefined : value;
  }
  const parsed = configSchema.parse(env);
  _config = {
    ...parsed,
    UPLOADS_DIR: parsed.UPLOADS_DIR ?? join(parsed.DATA_DIR, "uploads"),
    BRANDING_DIR: parsed.BRANDING_DIR ?? join(parsed.DATA_DIR, "branding"),
    FILE_REQUEST_MAX_SIZE: parsed.FILE_REQUEST_MAX_SIZE ?? parsed.FILE_MAX_SIZE,
    // A request lets anyone with its link upload files and a note, so it follows the other
    // two: an instance that keeps either behind the login keeps requests there too.
    OIDC_PROTECT_REQUESTS:
      parsed.OIDC_PROTECT_REQUESTS ?? (parsed.OIDC_PROTECT_FILES || parsed.OIDC_PROTECT_NOTES),
    OIDC_ENABLED: false,
  } as Config;

  // Cross-field validation - Files
  if (_config.ENABLED_SERVICES.includes("file")) {
    if (!_config.FILE_EXPIRE_OPTIONS_SEC.includes(_config.FILE_DEFAULT_EXPIRE_SEC)) {
      throw new Error(
        `FILE_DEFAULT_EXPIRE_SEC (${_config.FILE_DEFAULT_EXPIRE_SEC}) must be one of FILE_EXPIRE_OPTIONS_SEC (${_config.FILE_EXPIRE_OPTIONS_SEC.join(", ")})`
      );
    }
    if (!_config.FILE_DOWNLOAD_OPTIONS.includes(_config.FILE_DEFAULT_DOWNLOAD)) {
      throw new Error(
        `FILE_DEFAULT_DOWNLOAD (${_config.FILE_DEFAULT_DOWNLOAD}) must be one of FILE_DOWNLOAD_OPTIONS (${_config.FILE_DOWNLOAD_OPTIONS.join(", ")})`
      );
    }
  }

  // Cross-field validation - Notes
  if (_config.ENABLED_SERVICES.includes("note")) {
    if (!_config.NOTE_EXPIRE_OPTIONS_SEC.includes(_config.NOTE_DEFAULT_EXPIRE_SEC)) {
      throw new Error(
      `NOTE_DEFAULT_EXPIRE_SEC (${_config.NOTE_DEFAULT_EXPIRE_SEC}) must be one of NOTE_EXPIRE_OPTIONS_SEC (${_config.NOTE_EXPIRE_OPTIONS_SEC.join(", ")})`
    );
  }
    if (!_config.NOTE_VIEW_OPTIONS.includes(_config.NOTE_DEFAULT_VIEWS)) {
      throw new Error(
        `NOTE_DEFAULT_VIEWS (${_config.NOTE_DEFAULT_VIEWS}) must be one of NOTE_VIEW_OPTIONS (${_config.NOTE_VIEW_OPTIONS.join(", ")})`
      );
    }
  }

  // Cross-field validation - File requests
  if (_config.ENABLED_SERVICES.includes("request")) {
    if (!_config.FILE_REQUEST_EXPIRE_OPTIONS_SEC.includes(_config.FILE_REQUEST_DEFAULT_EXPIRE_SEC)) {
      throw new Error(
        `FILE_REQUEST_DEFAULT_EXPIRE_SEC (${_config.FILE_REQUEST_DEFAULT_EXPIRE_SEC}) must be one of FILE_REQUEST_EXPIRE_OPTIONS_SEC (${_config.FILE_REQUEST_EXPIRE_OPTIONS_SEC.join(", ")})`,
      );
    }
    if (!_config.FILE_REQUEST_UPLOAD_OPTIONS.includes(_config.FILE_REQUEST_DEFAULT_UPLOADS)) {
      throw new Error(
        `FILE_REQUEST_DEFAULT_UPLOADS (${_config.FILE_REQUEST_DEFAULT_UPLOADS}) must be one of FILE_REQUEST_UPLOAD_OPTIONS (${_config.FILE_REQUEST_UPLOAD_OPTIONS.join(", ")})`,
      );
    }
    if (!_config.FILE_REQUEST_DOWNLOAD_OPTIONS.includes(_config.FILE_REQUEST_DEFAULT_DOWNLOADS)) {
      throw new Error(
        `FILE_REQUEST_DEFAULT_DOWNLOADS (${_config.FILE_REQUEST_DEFAULT_DOWNLOADS}) must be one of FILE_REQUEST_DOWNLOAD_OPTIONS (${_config.FILE_REQUEST_DOWNLOAD_OPTIONS.join(", ")})`,
      );
    }
    // Every upload passes the FILE_MAX_SIZE check as well, so a larger value could never be used.
    if (_config.FILE_REQUEST_MAX_SIZE > _config.FILE_MAX_SIZE) {
      throw new Error(
        `FILE_REQUEST_MAX_SIZE (${_config.FILE_REQUEST_MAX_SIZE}) must not exceed FILE_MAX_SIZE (${_config.FILE_MAX_SIZE})`,
      );
    }
  }

  // Cross-field validation - S3 storage
  if (_config.STORAGE_BACKEND === "s3") {
    const required: Array<[string, unknown]> = [
      ["S3_BUCKET", _config.S3_BUCKET],
      ["S3_REGION", _config.S3_REGION],
      ["S3_ACCESS_KEY", _config.S3_ACCESS_KEY],
      ["S3_SECRET_KEY", _config.S3_SECRET_KEY],
    ];
    const missing = required.filter(([, v]) => !v).map(([k]) => k);
    if (missing.length > 0) {
      throw new Error(
        `STORAGE_BACKEND=s3 requires: ${missing.join(", ")}`,
      );
    }
    if (_config.S3_MEMORY_LIMIT < _config.S3_PART_SIZE) {
      console.warn(
        "[config] S3_MEMORY_LIMIT is below S3_PART_SIZE, so uploads to S3 send one part at a time",
      );
    }
  }

  if (_config.FILE_UPLOAD_WS_MEMORY_LIMIT < _config.FILE_UPLOAD_WS_MAX_BUFFER) {
    console.warn(
      "[config] FILE_UPLOAD_WS_MEMORY_LIMIT is below FILE_UPLOAD_WS_MAX_BUFFER, so a single upload over WebSocket gets less than its buffer",
    );
  }

  // Cross-field validation - Storage limit. Both are workable, so they warn instead of throwing.
  if (_config.STORAGE_MAX_SIZE > 0) {
    // The limit is one for all senders, and nothing else caps what one of them may take.
    if (_config.FILE_UPLOAD_QUOTA_BYTES <= 0) {
      console.warn(
        "[config] STORAGE_MAX_SIZE is set while FILE_UPLOAD_QUOTA_BYTES is 0, so one sender can take the whole storage limit and every other upload is refused until space is freed. Set FILE_UPLOAD_QUOTA_BYTES to cap what each sender may upload.",
      );
    }
    if (_config.STORAGE_MAX_SIZE < _config.FILE_MAX_SIZE) {
      console.warn(
        "[config] STORAGE_MAX_SIZE is below FILE_MAX_SIZE, so an upload of the largest allowed size never fits and the upload pages always show that storage is low.",
      );
    }
  }

  if (
    _config.NOTE_STORAGE_MAX_SIZE > 0 &&
    _config.NOTE_STORAGE_MAX_SIZE < _config.NOTE_MAX_SIZE
  ) {
    console.warn(
      "[config] NOTE_STORAGE_MAX_SIZE is below NOTE_MAX_SIZE, so a note of the largest allowed size never fits and the note page always shows that storage is low.",
    );
  }

  // Cross-field validation - OIDC
  const oidcPartiallyConfigured =
    _config.OIDC_ISSUER ||
    _config.OIDC_CLIENT_ID ||
    _config.OIDC_CLIENT_SECRET;

  if (oidcPartiallyConfigured) {
    const missing: string[] = [];
    if (!_config.OIDC_ISSUER) missing.push("OIDC_ISSUER");
    if (!_config.OIDC_CLIENT_ID) missing.push("OIDC_CLIENT_ID");
    if (!_config.OIDC_CLIENT_SECRET) missing.push("OIDC_CLIENT_SECRET");
    if (missing.length > 0) {
      throw new Error(`OIDC is partially configured. Missing: ${missing.join(", ")}`);
    }
    if (!_config.OIDC_SESSION_SECRET) {
      _config.OIDC_SESSION_SECRET = randomBytes(48).toString("base64");
      console.warn(
        "[oidc] WARNING: OIDC_SESSION_SECRET is not set - a random secret was generated at startup. "
        + "All active sessions will be invalidated on every server restart. "
        + "Set OIDC_SESSION_SECRET in your environment to persist sessions across restarts.",
      );
    } else if (_config.OIDC_SESSION_SECRET.length < 32) {
      throw new Error("OIDC_SESSION_SECRET must be at least 32 characters long");
    } else if (/change-?me/i.test(_config.OIDC_SESSION_SECRET)) {
      // The placeholder of .env.example is long enough, and anyone who read it could sign a
      // session for this instance (GHSA-8m5x-35mm-7jmw).
      throw new Error(
        "OIDC_SESSION_SECRET still holds the placeholder - generate one with: openssl rand -hex 32",
      );
    }
    if (!_config.OIDC_ISSUER!.startsWith("https://")) {
      if (_config.OIDC_ALLOW_INSECURE_ISSUER) {
        console.warn("[oidc] WARNING: OIDC_ISSUER is using HTTP instead of HTTPS. This exposes OAuth tokens to network interception and is insecure in production.");
      } else {
        throw new Error(
          "OIDC_ISSUER is using HTTP instead of HTTPS. This exposes OAuth tokens to network interception and is insecure in production. "
          + "To allow a non-HTTPS issuer for testing, set OIDC_ALLOW_INSECURE_ISSUER to true.",
        );
      }
    }
    if (
      !_config.OIDC_PROTECT_FILES
      && !_config.OIDC_PROTECT_NOTES
      && !_config.OIDC_PROTECT_REQUESTS
    ) {
      console.warn(
        "[oidc] WARNING: OIDC_PROTECT_FILES, OIDC_PROTECT_NOTES and OIDC_PROTECT_REQUESTS are false - OIDC is enabled but no upload routes are protected.",
      );
    }
    _config.OIDC_ENABLED = true;
  }

  // Cross-field validation - Branding
  if (_config.CUSTOM_LOGO && /^https?:\/\//.test(_config.CUSTOM_LOGO)) {
    console.warn(
      `[branding] NOTE: CUSTOM_LOGO points at an external host (${new URL(_config.CUSTOM_LOGO).origin}). `
      + "Every visitor's browser loads the image from there, so that host sees their IP address, "
      + "and its origin is added to the Content Security Policy. "
      + `To serve the logo from this instance instead, put the file into ${_config.BRANDING_DIR} `
      + "and set CUSTOM_LOGO=/branding/<filename>.",
    );
  }
  if (_config.CUSTOM_OG_IMAGE && !isPreviewImage(_config.CUSTOM_OG_IMAGE)) {
    console.warn(
      "[branding] WARNING: CUSTOM_OG_IMAGE is not a PNG, JPEG, WebP, or GIF file. "
      + "Most messengers and social networks show no image in link previews for other formats.",
    );
  } else if (
    !_config.CUSTOM_OG_IMAGE
    && _config.CUSTOM_LOGO
    && !isPreviewImage(_config.CUSTOM_LOGO)
  ) {
    console.log(
      "[branding] Link previews show no image because CUSTOM_LOGO is not a PNG, JPEG, WebP, or GIF file. "
      + "Set CUSTOM_OG_IMAGE to a separate preview image.",
    );
  }

  return _config;
}

/**
 * Get the already-loaded config. Throws if loadConfig() has not been called.
 */
export function getConfig(): Config {
  if (!_config) throw new Error("Config not loaded. Call loadConfig() first.");
  return _config;
}
