// Lexical retrieval over a single topic's markdown body. Instead of stuffing the
// whole document into the prompt, we split it into passages and return only the
// ones most relevant to the question (TF-IDF cosine + phrase boost). This is
// deterministic and dependency-free; semantic (embedding) retrieval is a future
// upgrade that can implement the same `retrieve` contract.

// A small multilingual stopword set (es/en/pt/it/fr function words).
const STOPWORDS = new Set(
  (
    "the a an of to in on and or but is are was were be been being it its this that these those for with as by at from " +
    "el la los las un una unos unas de del a en y o pero es son era con como por para que se su sus lo al " +
    "o a os as um uma uns umas de do da dos das e ou mas com como por para que se seu " +
    "il lo la i gli le un uno una di del della e o ma con come per che si suo " +
    "le les des du de un une et ou mais avec comme pour que se son ses dans sur"
  ).split(/\s+/)
);

export interface Chunk {
  text: string;
  index: number;
}

export interface ScoredChunk extends Chunk {
  score: number;
}

const CHUNK_TARGET = 600; // approx chars per passage

/** Below this fraction of the best score, a passage is treated as filler. */
const NEAR_IRRELEVANT = 0.25;

const DIACRITICS = /[̀-ͯ]/g;

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(DIACRITICS, "");
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length > 1 && !STOPWORDS.has(tok));
}

// Provenance notes ("## Fuentes de este tema") name the works a learner asks
// about, so they outrank the passages that answer. They are for readers of the
// page and maintainers of the corpus, not grounding for the tutor.
const SOURCES_HEADING = /^(#{1,6})\s+(fuentes(\s+de\s+este\s+tema)?|sources)\s*$/i;

function withoutSourcesSections(markdown: string): string {
  const kept: string[] = [];
  let skippingLevel = 0;
  for (const line of markdown.split("\n")) {
    const heading = line.match(/^(#{1,6})\s/);
    if (skippingLevel && heading && heading[1].length <= skippingLevel) skippingLevel = 0;
    if (!skippingLevel) {
      const sources = line.trim().match(SOURCES_HEADING);
      if (sources) {
        skippingLevel = sources[1].length;
        continue;
      }
      kept.push(line);
    }
  }
  return kept.join("\n");
}

/** Splits markdown into passages, grouping paragraphs up to ~CHUNK_TARGET chars. */
export function chunkMarkdown(body: string): Chunk[] {
  // Normalize line endings first: the topic files are CRLF, and a blank line
  // there is "\r\n\r\n", which /\n{2,}/ does not match. Without this every
  // document collapses into a single passage and retrieval silently no-ops.
  const blocks = withoutSourcesSections(body.replace(/\r\n?/g, "\n"))
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const chunks: Chunk[] = [];
  let buffer = "";
  let endsWithHeading = false;
  for (const block of blocks) {
    // A passage never ends on a heading: split there, the heading would be
    // retrieved without the text it introduces. The next block always joins it.
    if (buffer && !endsWithHeading && buffer.length + block.length > CHUNK_TARGET) {
      chunks.push({ text: buffer, index: chunks.length });
      buffer = block;
    } else {
      buffer = buffer ? `${buffer}\n\n${block}` : block;
    }
    endsWithHeading = /^#{1,6}\s/.test(block);
  }
  if (buffer) chunks.push({ text: buffer, index: chunks.length });
  return chunks;
}

function termFreq(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const tok of tokens) tf.set(tok, (tf.get(tok) ?? 0) + 1);
  return tf;
}

/** A passage prepared for ranking: its text plus the tokens derived from it. */
export interface ScorableDoc {
  text: string;
  tokens: string[];
}

/**
 * TF-IDF cosine of `query` against each document, plus a small boost when a
 * document literally contains the query phrase. IDF is computed over whatever
 * set is passed in — a single topic's passages when ranking inside a document,
 * or every passage in the corpus when searching across topics.
 */
export function scoreDocuments(docs: ScorableDoc[], query: string): number[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return docs.map(() => 0);

  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const term of new Set(doc.tokens)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const N = docs.length;
  const idf = (term: string) => Math.log(1 + N / (1 + (df.get(term) ?? 0)));

  const queryTf = termFreq(queryTokens);
  const normalizedQuery = normalize(query);

  return docs.map((doc) => {
    const tf = termFreq(doc.tokens);
    let dot = 0;
    let docNorm = 0;
    let queryNorm = 0;

    for (const [term, qf] of queryTf) {
      const w = idf(term);
      const qWeight = qf * w;
      const dWeight = (tf.get(term) ?? 0) * w;
      dot += qWeight * dWeight;
      queryNorm += qWeight * qWeight;
    }
    for (const [term, cf] of tf) {
      const dWeight = cf * idf(term);
      docNorm += dWeight * dWeight;
    }

    let score = queryNorm && docNorm ? dot / (Math.sqrt(queryNorm) * Math.sqrt(docNorm)) : 0;
    if (normalizedQuery.length > 8 && normalize(doc.text).includes(normalizedQuery)) {
      score += 0.25;
    }
    return score;
  });
}

/** Returns the top-k passages of `body` most relevant to `query`. */
export function retrieve(body: string, query: string, k = 4): ScoredChunk[] {
  const chunks = chunkMarkdown(body);
  if (chunks.length <= k) {
    return chunks.map((c) => ({ ...c, score: 1 }));
  }
  if (tokenize(query).length === 0) {
    return chunks.slice(0, k).map((c) => ({ ...c, score: 0 }));
  }

  const scores = scoreDocuments(
    chunks.map((c) => ({ text: c.text, tokens: tokenize(c.text) })),
    query
  );

  const scored = chunks.map((chunk, i) => ({ ...chunk, score: scores[i] }));
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const best = ranked[0].score;
  const picked = new Map<number, ScoredChunk>();

  // Passages that genuinely match come first.
  for (const chunk of ranked) {
    if (picked.size >= k || best === 0 || chunk.score < best * NEAR_IRRELEVANT) break;
    picked.set(chunk.index, chunk);
  }
  // Rather than near-irrelevant filler, take what follows the matches: an
  // introduction names the concept, and the passage after it (a list, a table,
  // the quoted formulas) develops it without repeating the question's words.
  for (const chunk of [...picked.values()]) {
    const next = scored[chunk.index + 1];
    if (picked.size < k && next && !picked.has(next.index)) picked.set(next.index, next);
  }
  for (const chunk of ranked) {
    if (picked.size >= k) break;
    if (!picked.has(chunk.index)) picked.set(chunk.index, chunk);
  }

  return [...picked.values()].sort((a, b) => a.index - b.index); // keep original reading order
}

/** Convenience: the retrieved passages joined back into a single context string. */
export function retrieveContext(body: string, query: string, k = 4): string {
  return retrieve(body, query, k)
    .map((c) => c.text)
    .join("\n\n");
}

/**
 * Semantic retrieval when an embedding provider is configured, otherwise the
 * lexical default. Same contract as `retrieveContext`; safe to await everywhere.
 */
export async function retrieveContextAsync(
  body: string,
  query: string,
  k = 4
): Promise<string> {
  const { embeddingsEnabled, embedMany, embedOne, cosine } = await import("./embeddings");
  if (!embeddingsEnabled()) return retrieveContext(body, query, k);

  try {
    const chunks = chunkMarkdown(body);
    if (chunks.length <= k) return chunks.map((c) => c.text).join("\n\n");

    const [queryVec, chunkVecs] = await Promise.all([
      embedOne(query),
      embedMany(chunks.map((c) => c.text)),
    ]);

    return chunks
      .map((c, i) => ({ c, score: cosine(queryVec, chunkVecs[i]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k)
      .sort((a, b) => a.c.index - b.c.index)
      .map((x) => x.c.text)
      .join("\n\n");
  } catch {
    return retrieveContext(body, query, k);
  }
}
