// Starts the built server on an empty data directory for the end-to-end tests, behind a proxy
// that records everything the browsers send. Playwright runs it through `webServer` in
// playwright.config.ts, which passes the configuration as environment variables. Build the
// server and the SPA first.
//
// The recording is what the zero-knowledge check of every test searches. It sits in front of
// the server because Playwright does not see all traffic: no Service Worker requests in Firefox,
// no WebSocket frames in WebKit. What reaches this proxy is what reaches the server.
//
// With SNAPSHOT set to the data.tar.gz of an old release, the server starts on a copy of that
// release's data instead, see tests/support/compat.ts. It migrates the database like it would
// after an update.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { join } from "node:path";

const dataDir = process.env.DATA_DIR;
const proxyPort = Number(process.env.PROXY_PORT);
const serverPort = Number(process.env.PORT);
if (!dataDir || !proxyPort || !serverPort)
  throw new Error("DATA_DIR, PROXY_PORT and PORT are required");

rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });
// The large-file setup leaves gigabytes of ciphertext behind, which a finished run should not
// keep in the temp folder until the next one. The server exits on SIGTERM.
if (process.env.WIPE_ON_EXIT === "true") {
  process.on("exit", () => rmSync(dataDir, { recursive: true, force: true }));
}

if (process.env.SNAPSHOT) {
  execFileSync("tar", [
    "--extract",
    "--gzip",
    "--file",
    process.env.SNAPSHOT,
    "--directory",
    dataDir,
  ]);
  process.env.DATA_DIR = join(dataDir, "data");
  process.env.UPLOADS_DIR = join(dataDir, "uploads");
  extendExpiries(join(dataDir, "data", "db", "skysend.db"));
}

/**
 * Moves every expiry of a snapshot a year ahead, since the shares of a snapshot made months ago
 * have run out. Works on the schema of any release: every `expires_at` and `closes_at` column,
 * in seconds or in milliseconds as the column holds them.
 */
function extendExpiries(database) {
  const Database = createRequire(import.meta.resolve("../../apps/server/package.json"))(
    "better-sqlite3",
  );
  const db = new Database(database);
  const seconds = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  for (const { name: table } of tables) {
    for (const { name: column } of db.prepare(`PRAGMA table_info("${table}")`).all()) {
      if (column !== "expires_at" && column !== "closes_at") continue;
      db.prepare(
        `UPDATE "${table}" SET "${column}" = CASE WHEN "${column}" > 100000000000 THEN ? ELSE ? END`,
      ).run(seconds * 1000, seconds);
    }
  }
  db.close();
}

await import("../../apps/server/dist/index.js");

/** What reached the server: a label to name it and the bytes that were sent. */
const recorded = [];
/**
 * With RECORD_BODIES=false only request lines and headers are kept, no bodies and no WebSocket
 * frames. The large-file setup sends gigabytes, which no memory holds. A key or a name in a URL
 * or a header still shows, and a search for content says that it could not look.
 */
const recordBodies = process.env.RECORD_BODIES !== "false";
/** A runaway test should fail loudly instead of filling the memory of the machine. */
const MAX_RECORDED_BYTES = 1024 ** 3;
let recordedBytes = 0;

function record(label, bytes) {
  recordedBytes += bytes.length;
  if (recordedBytes > MAX_RECORDED_BYTES) throw new Error("The e2e proxy recorded more than 1 GiB");
  recorded.push({ label, bytes });
}

/** The request line and the headers, as the server gets them. */
function head(req, skip = new Set()) {
  let text = `${req.method} ${req.url} HTTP/1.1\r\n`;
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (skip.has(req.rawHeaders[i].toLowerCase())) continue;
    text += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
  }
  return `${text}\r\n`;
}

/** Answers a search of the recording: which of the needles were sent, and where. */
function scan(req, res) {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const { needles } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const hits = [];
    for (const { name, base64 } of needles) {
      const needle = Buffer.from(base64, "base64");
      for (const { label, bytes } of recorded) {
        if (bytes.includes(needle)) hits.push({ name, where: label });
      }
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ hits, bodies: recordBodies }));
  });
}

/** While it is set, the proxy answers like one whose server is down, see setOutage(). */
let outage = null;

/** Takes `{ status, body }` for an outage, or null to end it. Nothing reaches the server in one. */
function setOutage(req, res) {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    outage = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(204).end();
  });
}

/**
 * Unmasks the frames a client sends over a WebSocket and records each message. Client frames
 * are always masked, so the raw bytes would hide what they carry.
 */
function frameRecorder(label) {
  let pending = Buffer.alloc(0);
  let message = [];
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      if (pending.length < 2) return;
      const fin = (pending[0] & 0x80) !== 0;
      const masked = (pending[1] & 0x80) !== 0;
      let length = pending[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        length = Number(pending.readBigUInt64BE(2));
        offset = 10;
      }
      const mask = masked ? pending.subarray(offset, offset + 4) : null;
      if (masked) offset += 4;
      if (pending.length < offset + length) return;
      const payload = Buffer.from(pending.subarray(offset, offset + length));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      pending = pending.subarray(offset + length);
      message.push(payload);
      if (fin) {
        record(`${label} frame`, Buffer.concat(message));
        message = [];
      }
    }
  };
}

const proxy = http.createServer((req, res) => {
  if (req.url === "/__e2e__/scan" && req.method === "POST") return scan(req, res);
  if (req.url === "/__e2e__/outage" && req.method === "POST") return setOutage(req, res);
  if (outage) {
    req.resume();
    res.writeHead(outage.status, { "content-type": "text/plain; charset=utf-8" });
    return res.end(outage.body);
  }

  const label = `${req.method} ${req.url}`;
  const body = [];
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: serverPort,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode, upstreamRes.statusMessage, upstreamRes.rawHeaders);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  if (recordBodies) req.on("data", (chunk) => body.push(chunk));
  req.on("end", () => {
    record(label, Buffer.from(head(req)));
    if (body.length > 0) record(`${label} body`, Buffer.concat(body));
  });
  req.pipe(upstream);
});

proxy.on("upgrade", (req, socket, firstBytes) => {
  const label = `WS ${req.url}`;
  // Without the offer of compression the frames stay readable for the recording.
  const handshake = head(req, new Set(["sec-websocket-extensions"]));
  record(label, Buffer.from(handshake));
  const recordFrames = frameRecorder(label);
  const upstream = net.connect(serverPort, "127.0.0.1", () => {
    upstream.write(handshake);
    if (firstBytes.length > 0) {
      if (recordBodies) recordFrames(firstBytes);
      upstream.write(firstBytes);
    }
    if (recordBodies) socket.on("data", recordFrames);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  const close = () => {
    socket.destroy();
    upstream.destroy();
  };
  socket.on("error", close);
  upstream.on("error", close);
});

// The timeouts of apps/server/src/index.ts, so the proxy in front meets the same server it would
// meet without this one. Node's 5 second keep-alive would let Caddy or Nginx reuse a connection
// just as it closes, the failure v2.11.3 fixed in the server.
proxy.headersTimeout = 60_000;
proxy.requestTimeout = 0;
proxy.keepAliveTimeout = 120_000;

proxy.listen(proxyPort, process.env.HOST, () => {
  console.log(`[e2e] Recording proxy on ${process.env.BASE_URL}`);
});
