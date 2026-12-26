<script setup lang="ts">
// The changelog: SkySend's GitHub releases, loaded in the browser when the page is opened, so a
// release shows up here the moment it is published (the site is built before the release exists).
// With `after`, only releases newer than that tag: the versions up to v3.5.0 stay below as the
// blocks of changelog.md, whose anchors the website links to.
// The release notes are Markdown written from pull requests, with bare `#123` and `@login` as
// GitHub writes them. They are rendered without raw HTML:
// markdown-it with `html: false` escapes every tag.
import MarkdownIt from "markdown-it"
import { nextTick, onMounted, ref } from "vue"

const props = defineProps<{ after?: string }>()

const REPO = "Skyfay/SkySend"
const RELEASES_URL = `https://github.com/${REPO}/releases`
const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const CACHE_KEY = "skysend-docs-releases"
const CACHE_MS = 10 * 60 * 1000
const MAX_PAGES = 5

type Release = { name: string; tag: string; date: string | null; prerelease: boolean; url: string; html: string }
type ApiRelease = { name: string | null; tag_name: string; published_at: string | null; prerelease: boolean; draft: boolean; html_url: string; body: string | null }

const releases = ref<Release[]>([])
const state = ref<"loading" | "ready" | "error">("loading")

const md = new MarkdownIt({ html: false, linkify: true, typographer: false })
// Links leave the docs in a new tab and pass nothing on.
const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options))
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  const href = tokens[i].attrGet("href") ?? ""
  if (/^https?:\/\//.test(href)) {
    tokens[i].attrSet("target", "_blank")
    tokens[i].attrSet("rel", "noopener noreferrer")
  }
  return defaultLinkOpen(tokens, i, options, env, self)
}

// GitHub alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) as the custom
// blocks of VitePress, the way VitePress renders them in its own pages. The title is a fixed word,
// never text from the notes.
const ALERTS: Record<string, string> = { note: "NOTE", tip: "TIP", important: "IMPORTANT", warning: "WARNING", caution: "CAUTION" }
md.core.ruler.after("block", "github-alerts", (state) => {
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "blockquote_open") continue
    const open = tokens[i]
    let end = i + 1
    while (end < tokens.length && (tokens[end].type !== "blockquote_close" || tokens[end].level !== open.level)) end++
    const first = tokens.slice(i, end).find((t) => t.type === "inline")
    const match = first ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i.exec(first.content) : null
    if (!first || !match || end === tokens.length) continue
    first.content = first.content.slice(match[0].length)
    open.type = "github_alert_open"
    open.meta = { type: match[1].toLowerCase() }
    tokens[end].type = "github_alert_close"
  }
})
md.renderer.rules.github_alert_open = (tokens, i) => {
  const type = tokens[i].meta.type as string
  return `<div class="${type} custom-block github-alert"><p class="custom-block-title">${ALERTS[type]}</p>\n`
}
md.renderer.rules.github_alert_close = () => "</div>\n"

/**
 * `@login` and `#123` outside code spans as links, as GitHub shows them: a login to its profile
 * (a bot to its app), a number to its pull request or issue (GitHub forwards one to the other).
 */
function linkReferences(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .split("`")
        .map((part, i) =>
          i % 2
            ? part
            : part
                .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\[bot\]/g, "$1[@$2\\[bot\\]](https://github.com/apps/$2)")
                .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\b(?!\[)/g, "$1[@$2](https://github.com/$2)")
                .replace(/(^|[\s(])#(\d+)\b/g, `$1[#$2](https://github.com/${REPO}/issues/$2)`),
        )
        .join("`"),
    )
    .join("\n")
}

/**
 * One heading level down, outside code blocks: the release name is the h2 of the page, so
 * "What's Changed" (`## …`) becomes its h3 and the sections (`### …`) h4.
 */
function demoteHeadings(text: string): string {
  let fence = false
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence
      return !fence && /^#{1,5} /.test(line) ? `#${line}` : line
    })
    .join("\n")
}

function toRelease(r: ApiRelease): Release {
  return {
    name: r.name?.trim() || r.tag_name,
    tag: r.tag_name,
    date: r.published_at,
    prerelease: r.prerelease,
    url: r.html_url,
    html: md.render(linkReferences(demoteHeadings(r.body ?? ""))),
  }
}

async function fetchAll(): Promise<ApiRelease[]> {
  const all: ApiRelease[] = []
  let url: string | null = API
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await fetch(url, { headers: { Accept: "application/vnd.github+json" } })
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    all.push(...((await res.json()) as ApiRelease[]))
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null
  }
  return all
}

/** The releases from this tab's cache (GitHub allows 60 unauthenticated requests an hour), or from GitHub. */
async function load(): Promise<ApiRelease[]> {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { at: number; data: ApiRelease[] } | null
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.data
  } catch {
    // A broken cache entry is fetched again.
  }
  const data = await fetchAll()
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }))
  } catch {
    // Storage full or off: the next visit fetches again.
  }
  return data
}

/** `v3.6.0-beta.2` → [3, 6, 0, 2], a final release sorts above its prereleases. */
function versionKey(tag: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.?(\d+))?/.exec(tag)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])] : null
}

/** Whether `tag` is a newer version than `after` (every tag when `after` is empty). */
function isNewer(tag: string, after: string | undefined): boolean {
  if (!after) return true
  const a = versionKey(tag)
  const b = versionKey(after)
  if (!a || !b) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

function formatDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric" }) : ""
}

onMounted(async () => {
  try {
    releases.value = (await load()).filter((r) => !r.draft && isNewer(r.tag_name, props.after)).map(toRelease)
    state.value = "ready"
    // A link to a release (`/changelog#v3.6.0`, as the website sets them) arrives before the
    // release is on the page, so scroll to it once it is.
    await nextTick()
    const hash = decodeURIComponent(window.location.hash.slice(1))
    if (hash && releases.value.some((r) => r.tag === hash)) document.getElementById(hash)?.scrollIntoView()
  } catch {
    state.value = "error"
  }
})
</script>

<template>
  <div class="releases">
    <p v-if="state === 'loading'" class="releases-status">Loading the releases from GitHub…</p>
    <div v-else-if="state === 'error'" class="tip custom-block">
      <p>The releases could not be loaded from GitHub just now. Read them on <a :href="RELEASES_URL" target="_blank" rel="noopener noreferrer">GitHub Releases</a>.</p>
    </div>
    <p v-else-if="!releases.length" class="releases-status">No newer release yet.</p>
    <section v-for="release in releases" v-else :key="release.tag" class="release">
      <h2 :id="release.tag">
        <a :href="release.url" target="_blank" rel="noopener noreferrer">{{ release.name }}</a>
        <Badge v-if="release.prerelease" type="warning" text="Prerelease" />
        <a class="header-anchor" :href="`#${release.tag}`" :aria-label="`Permalink to ${release.name}`"></a>
      </h2>
      <p v-if="release.date" class="release-date">{{ formatDate(release.date) }}</p>
      <!-- Rendered by markdown-it with html: false, so the notes cannot inject markup. -->
      <div class="release-body" v-html="release.html"></div>
    </section>
  </div>
</template>

<style scoped>
.releases-status,
.release-date {
  color: var(--vp-c-text-2);
}

.release-date {
  margin-top: -8px;
  font-size: 14px;
}

.release h2 a:not(.header-anchor) {
  color: inherit;
  text-decoration: none;
}
</style>
