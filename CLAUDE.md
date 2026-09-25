# LearnPhilosophy — guidance for AI agents

An AI philosophy tutor built on SolidJS + SolidStart v2 (Vite + Nitro, SSR), Tailwind, and a
canvas knowledge graph. The goal is to teach philosophy to people who know
nothing about philosophy *or* AI — favor clarity and friendliness over jargon.

## How to run

- Needs at least one LLM provider key. `.env` is read by the **dev server only**;
  in production they must be real environment variables (see `.env.example`).
- Framework config lives in `vite.config.ts` (SolidStart v2 dropped
  `app.config.ts` and vinxi).

## Architecture

The chat API (`src/routes/api/ask.ts`) is a **thin handler**. Real logic lives in
composable layers — keep it that way:

- `src/lib/agent/pipeline.ts` — orchestration. Add new steps here, not in the route.
- `src/lib/llm/*` — one file per provider; `provider.ts` does selection + fallback.
- `src/lib/prompts/*` — all prompts live here, not inline in provider code.
- `src/lib/security/*` — `input-guard` (validation, rate limit) and `output-filter`
  (strips `<think>` reasoning). Any model/output safety belongs here.
- `src/lib/ontology.ts` — the typed knowledge graph; it is the grounding layer.
- `src/i18n/locale.ts` — supported locales: es, en, pt, it, fr.

## Conventions

- TypeScript, SolidJS primitives (`createSignal`, `createMemo`, `Show`, `For`).
- The tutor must answer in the user's `locale`, regardless of source-content
  language (hybrid i18n: source content stays in its original language).
- **Never display fabricated metrics.** Resource counts are derived from real
  listed resources; do not reintroduce invented `learnerCount` figures in the UI.
- Topic content is markdown in `src/content/topics/`; see `_template.md`.

## Compiled knowledge base

**Run `npm run knowledge` after any topic change** — a topic is invisible to the
app until it is in `src/content/topics-meta.json`. Workflow details:
`src/content/CLAUDE.md`.

Metadata (`lib/content.ts`, from that JSON) is client-safe; markdown bodies live in
`lib/content-body.ts` and are **server-only** — importing them (or anything that
does: `agent/tools/registry.ts`, `retrieval/corpus.ts`) from a component puts the
whole corpus in the browser bundle. Pages get a body via a server function.

## Roadmap context

Roadmap and phase history: `docs/architecture.md`. Agent-tool conventions:
`src/lib/agent/CLAUDE.md`.

## New layers (Phase 3)

- `lib/retrieval` — lexical passage retrieval, two scopes: `index.ts` within one
  topic (the pipeline trims large bodies to the top-k passages) and `corpus.ts`
  across the whole library (grounds the global chat bar, which has no slug).
  Keep the `retrieve` / `searchCorpus` contracts stable so embeddings can replace
  the internals later.
- `lib/observability/{tracer,cost}` — one structured JSON log line per request.
- `evals/golden.json` + `src/routes/api/eval.ts` + `npm run eval` — retrieval
  grounding eval, no LLM key required.

## Verifying changes

Gates are in `.claude/rules/testing.md`. For prompt/pipeline/retrieval changes,
also run `npm run eval` against a dev server; the manual answer-quality rubric
lives in `EVALS.md`.
