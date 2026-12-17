/**
 * SkySend Report Worker
 *
 * Handles abuse reports for files/notes shared through any SkySend instance.
 * Looks up the reporting instance's abuse contact email from the public
 * instances registry and sends the report through Cloudflare Email Sending, from the
 * onboarded subdomain mail.skysend.app, which signs it with DKIM.
 */

interface Env {
  REPORT_EMAIL: SendEmail;
  TURNSTILE_SECRET: string;
}

interface ReportBody {
  reason?: unknown;
  comment?: unknown;
  url?: unknown;
  token?: unknown;
  replyEmail?: unknown;
}

interface RegistryInstance {
  url: string;
  contact?: { abuse?: string | null };
}

const ALLOWED_ORIGINS = ["https://skysend.app", "https://www.skysend.app"];

const FROM_ADDRESS = "no-reply@mail.skysend.app";
const FROM_NAME = "SkySend Report";
const INSTANCES_API = "https://docs.skysend.app/instances.json";

/**
 * The share links that can be reported: files, notes and the upload link of a file request,
 * as the last segment of an https link. Never an inbox link, whose key opens every file of
 * every sender and would travel on to the abuse contact in the report email.
 */
const REPORTABLE_PATH = /\/(?:file|note|request)\/[^/]+\/?$/i;
const INBOX_PATH = /\/inbox\//i;
/** The longest address SMTP allows (RFC 5321). */
const MAX_EMAIL_LENGTH = 254;
/**
 * The address goes into a mailto link. There, "?" starts header fields and "&" separates
 * them, so an address carrying these would preload recipients, subject or body of the
 * operator's reply. The website's own check (z.email) never lets them through, this keeps a
 * direct call to the Worker on the same rule.
 */
const MAILTO_UNSAFE = /[?#&%/]/;
/**
 * Bounds on the body, so one captcha token cannot send an operator a multi-megabyte email
 * and a body is only parsed when it can be a report. The website sends at most the seven
 * reasons of `website/src/lib/report.ts` and a comment of a few paragraphs.
 */
const MAX_BODY_BYTES = 16 * 1024;
/**
 * The reasons of `website/src/lib/report.ts`, word for word. Only these reach the email, so
 * the comment is the one free text field a caller controls.
 */
const REPORT_REASONS = new Set([
  "Spam, phishing or malware",
  "Violence or hate speech",
  "Harassment, intimidation or threats",
  "Human rights violation",
  "Copyright or intellectual property",
  "Illegal activities",
  "Other",
]);
const MAX_COMMENT_LENGTH = 5000;
const MAX_URL_LENGTH = 2048;
/**
 * A local part, then a domain of dot-separated labels. No label may contain a
 * dot, so the regex never has two ways to split the same input and runs in
 * linear time. The previous pattern backtracked quadratically on a long crafted
 * address (CodeQL js/polynomial-redos).
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const reqUrl = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const isAllowed =
      ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(?::\d+)?$/.test(origin);
    const allowedOrigin = isAllowed ? origin : "https://skysend.app";

    if (request.method === "OPTIONS") {
      return corsResponse(null, 204, allowedOrigin);
    }

    // GET /instances - proxy docs.skysend.app/instances.json with CORS headers
    if (request.method === "GET" && reqUrl.pathname === "/instances") {
      try {
        const res = await fetch(INSTANCES_API, {
          cf: { cacheTtl: 300, cacheEverything: true },
        });
        if (!res.ok)
          return corsResponse({ error: "Failed to fetch instances" }, 502, allowedOrigin);
        const data = await res.json();
        return corsResponse(data, 200, allowedOrigin);
      } catch {
        return corsResponse({ error: "Failed to fetch instances" }, 502, allowedOrigin);
      }
    }

    if (request.method !== "POST") {
      return corsResponse({ error: "Not found" }, 404, allowedOrigin);
    }

    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) {
      return corsResponse({ error: "Request body too large" }, 413, allowedOrigin);
    }

    let body: ReportBody;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) {
        return corsResponse({ error: "Request body too large" }, 413, allowedOrigin);
      }
      body = JSON.parse(text);
    } catch {
      return corsResponse({ error: "Invalid JSON" }, 400, allowedOrigin);
    }

    const { reason, comment, url, token, replyEmail } = body;

    // --- Turnstile validation ---
    if (!token || typeof token !== "string") {
      return corsResponse({ error: "Missing captcha token" }, 400, allowedOrigin);
    }

    const tsValid = await verifyTurnstile(
      token,
      request.headers.get("CF-Connecting-IP"),
      env.TURNSTILE_SECRET,
    );
    if (!tsValid) {
      return corsResponse({ error: "Captcha verification failed" }, 403, allowedOrigin);
    }

    // --- Input validation ---
    if (!url || typeof url !== "string" || url.length > MAX_URL_LENGTH) {
      return corsResponse({ error: "Missing URL" }, 400, allowedOrigin);
    }

    let reportedUrl: URL;
    try {
      reportedUrl = new URL(url);
    } catch {
      return corsResponse({ error: "Invalid URL" }, 400, allowedOrigin);
    }

    if (
      reportedUrl.protocol !== "https:" ||
      !REPORTABLE_PATH.test(reportedUrl.pathname) ||
      INBOX_PATH.test(reportedUrl.pathname)
    ) {
      return corsResponse(
        { error: "URL must point to a file, a note or a file request" },
        400,
        allowedOrigin,
      );
    }

    if (
      !Array.isArray(reason) ||
      reason.length === 0 ||
      reason.length > REPORT_REASONS.size ||
      new Set(reason).size !== reason.length ||
      !reason.every((r) => typeof r === "string" && REPORT_REASONS.has(r))
    ) {
      return corsResponse({ error: "At least one reason required" }, 400, allowedOrigin);
    }

    if (!comment || typeof comment !== "string" || comment.trim().length < 5) {
      return corsResponse({ error: "Comment too short" }, 400, allowedOrigin);
    }
    if (comment.length > MAX_COMMENT_LENGTH) {
      return corsResponse({ error: "Comment too long" }, 400, allowedOrigin);
    }

    if (
      replyEmail &&
      (typeof replyEmail !== "string" ||
        replyEmail.length > MAX_EMAIL_LENGTH ||
        !EMAIL_PATTERN.test(replyEmail) ||
        MAILTO_UNSAFE.test(replyEmail))
    ) {
      return corsResponse({ error: "Invalid reply email" }, 400, allowedOrigin);
    }

    // --- Lookup admin email from instances API ---
    // This also validates the instance is known (no hardcoded domain check needed)
    const instanceHost = reportedUrl.hostname;
    const adminEmail = await lookupInstanceEmail(instanceHost);

    if (!adminEmail) {
      return corsResponse(
        { error: "No contact email found for this instance" },
        404,
        allowedOrigin,
      );
    }

    // --- Build and send email ---
    const subject = `[Abuse Report] ${instanceHost}`;
    const htmlBody = buildHtmlEmail({
      instanceHost,
      url,
      reasons: reason as string[],
      comment: comment.trim(),
      replyEmail: (replyEmail as string) || null,
    });

    try {
      await env.REPORT_EMAIL.send({
        from: { email: FROM_ADDRESS, name: FROM_NAME },
        to: adminEmail,
        subject,
        html: htmlBody,
        text: buildTextEmail({
          instanceHost,
          url,
          reasons: reason as string[],
          comment: comment.trim(),
          replyEmail: (replyEmail as string) || null,
        }),
        // The operator answers the reporter directly, the reply never goes back to the Worker.
        ...(replyEmail ? { replyTo: replyEmail as string } : {}),
      });
    } catch (err) {
      // Only the error code: the message can carry the recipient's address.
      const code = (err as { code?: unknown }).code;
      console.error("Email send failed:", typeof code === "string" ? code : "unknown");
      return corsResponse({ error: "Failed to send report" }, 500, allowedOrigin);
    }

    return corsResponse({ success: true }, 200, allowedOrigin);
  },
} satisfies ExportedHandler<Env>;

async function lookupInstanceEmail(hostname: string): Promise<string | null> {
  try {
    const res = await fetch(INSTANCES_API, {
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    const instances = Array.isArray(data) ? (data as RegistryInstance[]) : [];
    const instance = instances.find((i) => {
      try {
        return new URL(i.url).hostname === hostname;
      } catch {
        return false;
      }
    });
    return instance?.contact?.abuse ?? null;
  } catch {
    return null;
  }
}

async function verifyTurnstile(token: string, ip: string | null, secret: string): Promise<boolean> {
  const formData = new FormData();
  formData.append("secret", secret);
  formData.append("response", token);
  if (ip) formData.append("remoteip", ip);

  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: formData,
  });

  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

/** Plain text part of the report, for clients that do not render HTML and for spam filters. */
function buildTextEmail({
  instanceHost,
  url,
  reasons,
  comment,
  replyEmail,
}: {
  instanceHost: string;
  url: string;
  reasons: string[];
  comment: string;
  replyEmail: string | null;
}): string {
  return [
    "Abuse Report - SkySend",
    "",
    `Instance: ${instanceHost}`,
    `Reported URL: ${url}`,
    "",
    "Reasons:",
    ...reasons.map((r) => `- ${r}`),
    "",
    "Details:",
    comment,
    ...(replyEmail ? ["", `Reply-To (Reporter): ${replyEmail}`] : []),
    "",
    "Sent via SkySend Report System - https://skysend.app/report/",
  ].join("\n");
}

function buildHtmlEmail({
  instanceHost,
  url,
  reasons,
  comment,
  replyEmail,
}: {
  instanceHost: string;
  url: string;
  reasons: string[];
  comment: string;
  replyEmail: string | null;
}): string {
  const reasonsList = reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("");
  const commentHtml = escapeHtml(comment).replace(/\n/g, "<br>");
  const replyEmailBlock = replyEmail
    ? `  <div class="field">
    <div class="label">Reply-To (Reporter)</div>
    <div class="value"><a href="mailto:${escapeHtml(replyEmail)}">${escapeHtml(replyEmail)}</a></div>
  </div>`
    : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; background: #f5f5f5; }
  .card { background: #fff; border-radius: 8px; padding: 24px; box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
  .header { background: linear-gradient(135deg, #46c89d, #34d399); padding: 16px 20px; border-radius: 8px; margin-bottom: 20px; }
  .header h1 { color: #fff; margin: 0; font-size: 18px; }
  .field { margin-bottom: 14px; padding: 12px; background: #f9f9f9; border-radius: 6px; border-left: 4px solid #46c89d; }
  .label { font-weight: bold; color: #777; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
  .value { color: #222; font-size: 14px; word-break: break-all; }
  .value a { color: #46c89d; }
  ul { margin: 4px 0; padding-left: 18px; }
  .footer { margin-top: 20px; padding-top: 14px; border-top: 1px solid #eee; color: #aaa; font-size: 11px; }
</style>
</head>
<body>
<div class="card">
  <div class="header">
    <h1>Abuse Report - SkySend</h1>
  </div>
  <div class="field">
    <div class="label">Instance</div>
    <div class="value">${escapeHtml(instanceHost)}</div>
  </div>
  <div class="field">
    <div class="label">Reported URL</div>
    <div class="value"><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></div>
  </div>
  <div class="field">
    <div class="label">Reasons</div>
    <div class="value"><ul>${reasonsList}</ul></div>
  </div>
  <div class="field">
    <div class="label">Details</div>
    <div class="value">${commentHtml}</div>
  </div>
  ${replyEmailBlock}
  <div class="footer">
    Sent via SkySend Report System - <a href="https://skysend.app/report/" style="color:#46c89d;">skysend.app/report</a>
  </div>
</div>
</body>
</html>`;
}

function corsResponse(body: unknown, status: number, origin: string): Response {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": origin || "https://skysend.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };

  return new Response(body ? JSON.stringify(body) : null, { status, headers });
}
