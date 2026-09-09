import { getContentSlugs, toSlug } from "./content";

// Server-only: the markdown bodies of every topic. Importing this from a
// component would put the whole corpus (~185 kB) into the client bundle — the
// browser gets `content.ts` (metadata) instead, and pages fetch a body through
// a server function.

// @ts-ignore — Vite provides import.meta.glob at runtime
const RAW_FILES: any = (import.meta as any).glob("../content/topics/*.md", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** Reads the slug out of a topic file's frontmatter, falling back to its name. */
function slugOf(filename: string, raw: string): string {
  const id = raw.match(/^---\r?\n[\s\S]*?^id:\s*(.+?)\s*$/m);
  if (id) return id[1].replace(/^["']|["']$/g, "");
  return toSlug(filename.replace(/\.md$/, ""));
}

/** Everything after the frontmatter block. */
function bodyOf(raw: string): string {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  return (match ? match[2] : raw).trim();
}

function buildBodyMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const [path, raw] of Object.entries(RAW_FILES) as [string, string][]) {
    const filename = path.split("/").pop() ?? "";
    if (filename.startsWith("_")) continue; // _template.md, _index.md
    map.set(slugOf(filename, raw), bodyOf(raw));
  }
  return map;
}

const BODY_MAP = buildBodyMap();

// topics-meta.json is generated from these same files by `npm run knowledge`.
// If someone edits a topic and forgets to regenerate, the site would quietly
// serve stale metadata — so say so loudly, once, at server start.
function warnIfMetaIsStale() {
  const onDisk = new Set(BODY_MAP.keys());
  const inMeta = new Set(getContentSlugs());
  const missing = [...onDisk].filter((s) => !inMeta.has(s));
  const extra = [...inMeta].filter((s) => !onDisk.has(s));
  if (missing.length === 0 && extra.length === 0) return;

  console.error(
    "[content] src/content/topics-meta.json is out of date — run `npm run knowledge`.\n" +
      (missing.length ? `  missing from metadata: ${missing.join(", ")}\n` : "") +
      (extra.length ? `  metadata for deleted topics: ${extra.join(", ")}\n` : "")
  );
}

warnIfMetaIsStale();

/** The markdown body for a slug, or undefined if the topic has no content file. */
export function getTopicBody(slug: string): string | undefined {
  return BODY_MAP.get(slug);
}
