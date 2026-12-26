import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CHANGELOG_URL } from "@/lib/content";

export interface Release {
  version: string;
  /** YYYY-MM-DD, or null while its block still says "Release: In Progress". */
  date: string | null;
  /** The link to the version on the changelog page of the docs site. */
  href: string;
}

const GITHUB_RELEASES = "https://api.github.com/repos/Skyfay/SkySend/releases?per_page=100";
const FETCH_TIMEOUT_MS = 8000;

const GitHubReleasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    published_at: z.string().nullable(),
    draft: z.boolean(),
    prerelease: z.boolean(),
  })
);

/** The anchor VitePress gives a heading, so a release links to its own block. */
function vitepressSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase();
}

/** `v3.5.0` → [3, 5, 0], for comparing stable versions. */
function versionKey(version: string): number[] {
  return version.slice(1).split(".").map(Number);
}

function isNewer(a: string, b: string): boolean {
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/**
 * The versions up to v3.5.0, newest first, from their blocks in
 * `docs/changelog.md`. Each links to its block and gets its date from the
 * "Released" line. Pre-releases like v3.0.0-beta are left out. Empty when the
 * build runs without the rest of the repository.
 */
function changelogReleases(): Release[] {
  let text: string;
  try {
    text = fs.readFileSync(path.join(process.cwd(), "..", "docs", "changelog.md"), "utf8");
  } catch {
    return [];
  }
  const releases: Release[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const head = line.match(/^## (v\d+\.\d+\.\d+)(?=\s|$)/);
    if (!head) return;
    const near = lines.slice(i + 1, i + 4).join("\n");
    const released = near.match(/\*Released: ([A-Za-z]+ \d{1,2}, \d{4})\*/);
    const date = released ? new Date(`${released[1]} UTC`) : null;
    const title = line.slice(3).replace(/&amp;/g, "&");
    releases.push({
      version: head[1],
      date: date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null,
      href: `${CHANGELOG_URL}#${vitepressSlug(title)}`,
    });
  });
  return releases;
}

/**
 * The releases published on GitHub, newest first, asked for once at build
 * time without a token. The changelog page of the docs site shows them with
 * the tag as anchor (`#v3.6.0`). Drafts and pre-releases are left out. Empty
 * when GitHub does not answer (offline, rate limit), so the build never fails
 * on it.
 */
async function githubReleases(): Promise<Release[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(GITHUB_RELEASES, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const parsed = GitHubReleasesSchema.safeParse(await res.json());
    if (!parsed.success) return [];
    return parsed.data
      .filter((r) => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name))
      .map((r) => ({
        version: r.tag_name,
        date: r.published_at ? r.published_at.slice(0, 10) : null,
        href: `${CHANGELOG_URL}#${r.tag_name}`,
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

let cached: Promise<Release[]> | null = null;

/**
 * Every version, newest first, read at build time: the GitHub releases newer
 * than the last block of `docs/changelog.md`, then those blocks. Since v3.5.0
 * a release is published on GitHub only, so a new version shows up with its
 * date at the next build of the site after its release.
 */
export function getReleases(): Promise<Release[]> {
  cached ??= (async () => {
    const fromChangelog = changelogReleases();
    const newest = fromChangelog[0]?.version;
    const fromGitHub = (await githubReleases()).filter((r) => !newest || isNewer(r.version, newest));
    return [...fromGitHub.sort((a, b) => (isNewer(a.version, b.version) ? -1 : 1)), ...fromChangelog];
  })();
  return cached;
}
