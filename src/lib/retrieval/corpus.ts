import { getAllMeta } from "~/lib/content";
import { getTopicBody } from "~/lib/content-body";
import { chunkMarkdown, tokenize, scoreDocuments } from "./index";

// Retrieval across the whole topic library, for questions that aren't scoped to
// one topic (the global chat bar). Same lexical approach as single-document
// retrieval, but IDF is computed over every passage in the corpus, so a term
// that is rare across philosophy — "noúmeno" — outweighs one that is everywhere.
//
// Server-only: it reads the markdown bodies.

export interface CorpusPassage {
  slug: string;
  topicName: string;
  text: string;
  score: number;
}

interface IndexedPassage {
  slug: string;
  topicName: string;
  text: string;
  tokens: string[];
}

let index: IndexedPassage[] | null = null;

/** Builds the passage index once per process; the corpus is static at runtime. */
function getIndex(): IndexedPassage[] {
  if (index) return index;

  const passages: IndexedPassage[] = [];
  for (const meta of getAllMeta()) {
    const body = getTopicBody(meta.id);
    if (!body) continue;
    for (const chunk of chunkMarkdown(body)) {
      passages.push({
        slug: meta.id,
        topicName: meta.name,
        text: chunk.text,
        tokens: tokenize(chunk.text),
      });
    }
  }
  index = passages;
  return index;
}

/**
 * Top-k passages across every topic. At most `perTopic` passages come from the
 * same topic, so one long article can't crowd out the rest of the library.
 */
export function searchCorpus(query: string, k = 4, perTopic = 2): CorpusPassage[] {
  if (tokenize(query).length === 0) return [];

  const passages = getIndex();
  const scores = scoreDocuments(passages, query);

  const ranked = passages
    .map((p, i) => ({ ...p, score: scores[i] }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score);

  const taken = new Map<string, number>();
  const picked: CorpusPassage[] = [];
  for (const passage of ranked) {
    if (picked.length >= k) break;
    const used = taken.get(passage.slug) ?? 0;
    if (used >= perTopic) continue;
    taken.set(passage.slug, used + 1);
    picked.push({
      slug: passage.slug,
      topicName: passage.topicName,
      text: passage.text,
      score: passage.score,
    });
  }
  return picked;
}

/**
 * Renders passages as a grounding block. Each passage is labelled with the topic
 * it came from so the tutor can attribute claims and name topics the learner can
 * open — the prompt asks for that traceability.
 */
export function formatPassages(passages: CorpusPassage[]): string {
  return passages
    .map((p) => `[${p.topicName}]\n${p.text}`)
    .join("\n\n");
}

/** Test seam: forces the index to be rebuilt on the next search. */
export function resetCorpusIndex(): void {
  index = null;
}
