# Testing & verification

Vitest is wired up. The gates, in the order CI runs them:

- `npm run typecheck` — `tsc --noEmit`. Must pass clean; this is the baseline.
- `npm test` — Vitest over `src/**/*.test.ts` and `evals/**/*.test.ts`.
- `npm run knowledge` + a `git diff` on `src/content/topics-meta.json` — a topic
  added without regenerating the metadata is invisible to the app.
- `npm run build`.

`.github/workflows/ci.yml` runs all four on push and PR. No API key is needed:
every test is offline.

## What is covered

- `security/output-filter` — the `<think>` stripper, including every possible
  chunk boundary (the tag can be split across stream chunks).
- `security/input-guard` — limits, slug validation, history caps, rate-limit
  window (fake timers).
- `lib/retrieval` — chunking and ranking. **The CRLF regression lives here**: the
  topic files use CRLF, and splitting on `/\n{2,}/` alone silently collapsed each
  document into one passage, so retrieval returned whole files and did nothing.
- `agent/conversation` — history trimming and rejection of malformed turns.
- `agent/router` — greeting / navigation / question intent.
- `evals/golden.test.ts` — the retrieval-grounding eval, offline. This is the
  CI-safe twin of `npm run eval` (which needs a running dev server).

## Writing new tests

- Colocate as `*.test.ts` next to the module.
- Prefer pure logic. Anything that needs a provider key does not belong in `npm test`.
- Fixtures must be realistic in size: `chunkMarkdown` packs paragraphs up to
  ~600 chars, so toy three-line documents collapse into a single passage and
  exercise nothing.
- When fixing a bug, add the failing test first and confirm it fails for the
  right reason before applying the fix.

## Still manual

- Answer quality against a real provider: the golden questions in `EVALS.md`, or
  `npm run eval -- --live` (LLM judge, needs a key).
- Anything touching prompts or a provider adapter should get one live run before
  it ships — the offline suite proves the plumbing, not the pedagogy.
