import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { retrieveContext, chunkMarkdown } from "~/lib/retrieval";
import golden from "./golden.json";

// The retrieval-grounding eval, run offline. `npm run eval` does the same thing
// against a live dev server; this version needs no server and no API key, so it
// can gate CI. Topic bodies are read from disk rather than through the app's
// loader, which keeps the test independent of the Vite glob.

const TOPICS_DIR = join(process.cwd(), "src", "content", "topics");

function loadBodies(): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const file of readdirSync(TOPICS_DIR)) {
    if (!file.endsWith(".md") || file.startsWith("_")) continue;
    const raw = readFileSync(join(TOPICS_DIR, file), "utf8");
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!match) continue;
    const id = match[1].match(/^id:\s*(.+?)\s*$/m);
    if (id) bodies.set(id[1].replace(/^["']|["']$/g, ""), match[2].trim());
  }
  return bodies;
}

const BODIES = loadBodies();

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

describe("golden retrieval grounding", () => {
  it("has a golden set to run", () => {
    expect(golden.items.length).toBeGreaterThan(0);
  });

  it.each(golden.items)("$slug — $question", ({ slug, question, expect: terms }) => {
    const body = BODIES.get(slug);
    expect(body, `no topic body for "${slug}"`).toBeDefined();

    const context = normalize(retrieveContext(body!, question, 4));
    const missing = terms.filter((term) => !context.includes(normalize(term)));
    const score = (terms.length - missing.length) / terms.length;

    expect(score, `missing terms: ${missing.join(", ")}`).toBeGreaterThanOrEqual(golden.threshold);
  });

  // Guards the eval itself: if retrieval ever collapses documents into a single
  // passage again, the checks above would pass by handing over the whole file.
  it("grades trimmed context, not whole documents", () => {
    for (const { slug } of golden.items) {
      const body = BODIES.get(slug);
      if (!body || body.length <= 1500) continue;
      expect(chunkMarkdown(body).length, `${slug} produced one passage`).toBeGreaterThan(1);
    }
  });
});
