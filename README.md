# LearnPhilosophy

An AI tutor that teaches philosophy through an interactive knowledge graph and a
grounded chat. The landing page renders topics as a force-directed graph; each
topic page offers curated resources, a local knowledge map, and an "Ask the
tutor" panel whose answers are grounded in the topic's content and a typed
ontology.

## Stack

- **Framework:** SolidJS + SolidStart v2 (Vite + Nitro), SSR enabled. Node 24+.
- **Styling:** Tailwind CSS.
- **Graph:** Canvas force simulation (`src/lib/graph/sim.ts`).
- **LLM backends:** Groq (OpenAI-compatible, default), Anthropic Claude as the
  fallback, plus Nebius and an OpenSpace MCP endpoint. Selected by which env vars
  are set, with runtime fallback in that order.

## Getting started

```bash
npm install
cp .env.example .env   # then fill in at least one provider key
npm run dev            # http://localhost:3000
```

Build and run production:

```bash
npm run build        # Vite + Nitro → .output/
npm start            # node .output/server/index.mjs
```

The production server does not read `.env` — that is a dev-server convenience.
Supply the provider keys as real environment variables on the host.

## Environment

Set **at least one** provider (see `.env.example`):

| Variable | Purpose |
|---|---|
| `GROQ_API_KEY` | Groq key (primary). Groq enables models per organization — a 403 "blocked at the organization level" means the model must be enabled in the Groq console. |
| `GROQ_MODEL` | Override model. Default: `openai/gpt-oss-120b`. |
| `NEBIUS_API_KEY` | Nebius Token Factory key. |
| `NEBIUS_MODEL` | Override model. Default: `MiniMaxAI/MiniMax-M2.5-fast` (non-reasoning). |
| `NEBIUS_EMBED_MODEL` | Optional. Enables semantic (embedding) retrieval; lexical if unset. |
| `NEBIUS_BASE_URL` | Optional. Any OpenAI-compatible endpoint (self-hosted model, test stub). |
| `ANTHROPIC_API_KEY` | Anthropic Claude (fallback). |
| `ANTHROPIC_MODEL` | Override model. Default: `claude-sonnet-5`. |
| `OPENSPACE_URL` | OpenSpace MCP endpoint (skill caching). |

Priority: `GROQ_API_KEY` → `ANTHROPIC_API_KEY` → `NEBIUS_API_KEY` → `OPENSPACE_URL`.
If a provider fails before streaming starts, the next one takes over — that covers
the tutor, the tool-using turn, the LLM judge and topic translation.

## Architecture (agent pipeline)

The chat endpoint is a thin HTTP handler; the work lives in composable layers
under `src/lib`, mirroring a production AI stack:

```
src/routes/api/ask.ts      HTTP handler: rate limit → validate → resolve → pipeline → stream
src/lib/agent/context.ts   Resolves the grounding context (body, ontology, resources) from a slug
src/lib/agent/pipeline.ts  Orchestrates provider selection + output filtering
src/lib/llm/               Provider adapters (openai-compatible, anthropic, openspace) + fallback
src/lib/prompts/           System-prompt templates (locale-aware)
src/lib/security/          input-guard (limits, rate limit), output-filter (<think>)
src/lib/agent/             conversation (history), types
src/lib/ontology.ts        Typed, validated knowledge graph injected into prompts
src/lib/content.ts         Topic metadata (client-safe) from src/content/topics-meta.json
src/lib/content-body.ts    Markdown bodies, server-only — never import from a component
src/i18n/locale.ts         Supported locales (es, en, pt, it, fr)
```

### Adding a topic

Create a markdown file in `src/content/topics/` following `_template.md`
(frontmatter: `id`, `name`, `tagline`, `category`, `tags`, `relatedTopics`), then
run `npm run knowledge` to regenerate `src/content/topics-meta.json` — the topic
only appears in search, the graph and the tutor once it is in that file. If you
forget, the dev server says so on startup.

### Evals

`evals/golden.json` holds questions with expected key terms. The offline
retrieval-grounding eval needs no LLM key:

```bash
npm run dev            # in one terminal
npm run eval           # retrieval grounding (no key, CI-safe)
npm run eval -- --live # full pipeline + LLM judge (needs a provider key)
```

`EVALS.md` keeps the original manual answer-quality rubric for reference.

### Observability

Every `/api/ask` request logs one structured JSON line (duration, provider,
estimated tokens + USD cost, whether retrieval fired) to stdout. See
`src/lib/observability/`.

### Knowledge base (compile sources into topics)

Drop sources into `raw/`, compile them into topics with the `knowledge-compiler`
agent, then regenerate the master index + health report:

```bash
npm run knowledge   # writes topics/_index.md + topics-meta.json + outputs/health-check-*.md
```

See [docs/knowledge-base.md](docs/knowledge-base.md) for the full
compiled-knowledge-base flow (`raw/` → topics → ontology + graph + tutor).

### Architecture

See [docs/architecture.md](docs/architecture.md) for the full request flow and
the mapping to the 9-layer production-AI reference.
