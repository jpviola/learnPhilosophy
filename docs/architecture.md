# Architecture

LearnPhilosophy is a SolidStart (SSR) app with an AI tutor. The chat endpoint is
a thin HTTP handler; everything else lives in composable layers under `src/lib`,
mapped to the 9-layer production-AI reference.

## Request flow (a tutor turn)

```
Client (AskPanel / GlobalChatBar via useAsk)
  │  POST /api/ask  { question, slug?, history, locale, level, mode, learnerContext, tools? }
  ▼
routes/api/ask.ts          thin handler
  ├─ security/input-guard   rate limit · length caps · enum + shape validation
  ├─ observability/tracer    start trace (latency, provider, tokens, cost)
  ├─ agent/router            greeting → instant reply · "open X" → navigation action
  ├─ agent/context           slug → topic body + ontology + resource titles
  ▼
lib/agent/pipeline.ts       orchestration
  ├─ lib/retrieval           pick top-k passages from the topic body (if large)
  ├─ lib/prompts/templates   system prompt: topic + ontology + level + mode + language
  ├─ lib/llm/provider        Groq → Anthropic → Nebius → OpenSpace, runtime fallback
  └─ security/output-filter  strip <think> reasoning across stream chunks
  ▼
  streamed text/plain  ──► counted for cost ──► trace.end()
```

The client sends a `slug`, never the knowledge base itself: `agent/context.ts`
looks the topic up in the library and builds the body, ontology map, and resource
titles server-side. **With no slug** — the global chat bar — it instead searches
the whole library (`lib/retrieval/corpus.ts`) for the passages most relevant to
the question, so an untethered chat is still grounded in the knowledge base
rather than in whatever the model remembers.

Without that rule the endpoint is a general-purpose LLM proxy and anything a
caller writes becomes the tutor's "primary source". `resolveAskRequest` copies
payload fields explicitly rather than spreading the parsed JSON, so an invented
`topicBody` can't ride along into the prompt. The one piece of client-supplied
free text left is `learnerContext` — the learner's own summary of what they've
studied, capped and clearly framed in the prompt as personalization, not source
material.

## Layers → 9-layer reference

| Reference layer | Here | Status |
|---|---|---|
| Query understanding | locale resolve + `agent/router` (intent) + `agent/query-rewriter` (anaphora) | done |
| Retrieval | `lib/retrieval` — lexical TF-IDF, or semantic embeddings when configured | done |
| Prompt management | `lib/prompts/templates` | done |
| Hallucination control | grounding via topic body + ontology; traceability instruction | partial |
| Security | `lib/security/{input-guard,output-filter}` + server-resolved grounding (`agent/context`) | done |
| Evaluation | `evals/golden.json` + `/api/eval` (grounding + `?mode=live` LLM-judge) | done |
| Monitoring | `lib/observability/tracer` (structured JSON logs) | done |
| Cost | `lib/observability/cost` (token + USD estimate) | done |
| Agent structure | `lib/agent/*`, levels + Socratic mode, learner memory | done |
| Tool use | `lib/agent/tools/*`, learning paths, quizzes, LLM function-calling | done |

## Tools, learning paths, and quizzes (Phase 4)

`lib/agent/tools/topic-tools.ts` exposes deterministic functions over the topic
graph + ontology (`getRelatedTopics`, `buildLearningPath`). `lib/agent/quiz.ts`
generates multiple-choice questions from topic metadata and the ontology, with no
randomness so SSR and client agree. The topic page renders an interactive
`LearningPath` (a study route that marks topics the learner has already visited)
and a `Quiz` (instant feedback, score).

When a chat turn sets `tools: true` (the global chat bar does), the pipeline runs
the **agentic loop** (`lib/agent/agentic.ts`): the model may call `search_topics`,
`get_topic_content` (reads the passages of a topic, so it can answer *from* the
library rather than name it), `get_related_topics`, and `build_learning_path`
(`lib/agent/tools/registry.ts`)
across up to a few rounds, then streams its final answer. Tool calls also produce
`actions` (topics + a learning path) returned to the client in the
`X-Tutor-Actions` header, which the chat bar renders as clickable links and a path.
Works on any OpenAI-compatible provider (Groq, Nebius) and on Anthropic: if the
first can't serve the turn, the loop is retried on Anthropic rather than dropping
to a plain answer, and only a failure on both falls back to one.

## Query understanding

Before generating, the route runs `agent/router.ts` (deterministic intent): a
greeting gets an instant localized reply with **no LLM call**; an explicit
"open X" surfaces that topic as a navigation action. The pipeline runs
`agent/query-rewriter.ts`, which expands short follow-up questions (anaphora like
"¿y él?") with the last substantive turn — for retrieval only, never changing the
question shown to the model.

## Retrieval

There are two scopes. **Within a topic**, `lib/retrieval/index.ts` chunks the
markdown into ~600-char passages and ranks them against the question.
**Across topics**, `lib/retrieval/corpus.ts` indexes every passage in the library
once per process and ranks them with IDF computed over the whole corpus, capping
how many passages any single topic contributes so one long article can't crowd
out the rest. Both share `scoreDocuments`: lexical TF-IDF cosine plus a phrase
boost. Cross-topic results are labelled with their topic (`[Kant]`) so the tutor
can attribute claims and name topics the learner can open.

Known limitation: being lexical, a question phrased with words the corpus uses
differently retrieves poorly (asking about Plato's "Ideas" ranks passages that
merely use the word "ideas"). That is the case embeddings would fix.

Within a topic, embeddings are already wired: when `NEBIUS_EMBED_MODEL` is set,
`retrieveContextAsync` ranks by embedding cosine similarity instead
(`lib/retrieval/embeddings.ts`, cached per chunk), falling back to lexical on any
error. Cross-topic search is still lexical only. The pipeline retrieves when the
body exceeds `RETRIEVAL_THRESHOLD` (1500 chars) and skips it when the context is
already a passage selection. Same `retrieve` contract either way.

## Evaluation

`/api/eval` (dev only) has two modes. Default = **retrieval grounding** (no key):
checks the retrieval layer surfaces the golden key terms. `?mode=live` runs the
full pipeline per golden question and grades the answer with an **LLM judge**
(`lib/evals/judge.ts`, needs a provider key). `npm run eval` runs grounding;
`npm run eval -- --live` runs the judge.

## Observability

Each request emits one JSON line via `lib/observability/tracer`: duration,
provider, locale/level/mode, whether retrieval fired, estimated input/output
tokens, and estimated USD cost. Ship stdout to any aggregator; this is where
OpenTelemetry would plug in.

## Internationalization

Hybrid: UI strings are fully localized (`src/i18n`, es/en/pt/it/fr); topic
content stays in its source language and the tutor translates on the fly via the
prompt's language directive. Locale is resolved from a cookie (SSR-consistent).

Topic bodies are translated on demand: when the body's `lang` frontmatter differs
from the UI locale, the topic page calls `POST /api/translate`, which translates
the markdown via the LLM and caches it in process memory (`lib/translate.ts`,
keyed by content hash, with in-flight de-duplication). The page shows an
"AI-translated" badge and a "show original" toggle; on any failure it falls back
to the original body.

## Plans (free / Plus)

`lib/billing/tiers.ts` is the single source of truth for what each plan gets:
daily questions, daily topic translations, how many passages of grounding the
tutor is given, answer length, and which provider serves it — free on Groq
(fast, ~$0.0004 an answer), Plus on Claude (~$0.006). `lib/billing/quota.ts`
meters usage per client per UTC day. Greetings are answered by the router with
no model call, so they don't spend anything.

The upsell has no page of its own: `components/PlusPanel.tsx` opens inside the
global chat bar, on demand or by itself when the day's allowance runs out.
Prices live in `tiers.ts` (ARS and USD, with the launch discount written out
rather than computed, and a test asserting the two agree).

### Payment webhooks

`POST /api/webhooks/mercadopago` and `POST /api/webhooks/lemonsqueezy` are the
only way anyone becomes Plus (`lib/billing/webhooks/handler.ts`). Each request:

1. **Signature.** Mercado Pago's `x-signature` (HMAC of `id;request-id;ts`) or
   Lemon Squeezy's `X-Signature` (HMAC of the raw body). No valid signature, no
   database or API access at all.
2. **Duplicate check** against `payment_events`.
3. **State from the provider's API**, never from the payload: the notification
   only says *which* subscription changed. Replayed or out-of-order deliveries
   can therefore only re-apply the current truth.
4. **Plan check.** A Mercado Pago preapproval must be monthly, in ARS, at no less
   than the launch price; a Lemon Squeezy subscription must be
   `LEMONSQUEEZY_VARIANT_ID`, which is required (the webhook answers 503
   without it, since otherwise any product in the store would grant Plus).
   Anything else is recorded and never granted.
5. **Account.** The id the checkout carried (`external_reference` /
   `checkout[custom][user_id]`), else a payer email matching exactly one
   account whose email is verified. Unverified addresses never match: anyone
   can sign up under someone else's email. While verification is off, a payment
   without a user id is always recorded as unmatched.
   No match is recorded with a null user, for manual reconciliation.
6. `grantSubscription`, then the event is recorded. Recording comes last so a
   failure anywhere answers 5xx and the provider's retry is not mistaken for a
   duplicate.

Active plans run to the next charge date plus `RENEWAL_GRACE_DAYS`, so a failed
renewal lapses on its own even if no webhook ever arrives. A cancellation keeps
the paid-through date; an event about a *different* subscription of the same
user never demotes one that is still paying.

Still to do before charging: create the plan/product in each provider, set the
`VITE_CHECKOUT_URL_*` links and the webhook secrets/keys (see `.env.example`),
and confirm with a real test purchase that Mercado Pago's checkout link carries
`external_reference` through to the preapproval — if it doesn't, activation
depends on the payer's Mercado Pago email matching their account email.

### Accounts and server-side entitlement

The plan is resolved by `lib/billing/entitlement.ts` from the request's session,
not from the request body. One query joins `neon_auth.session` → `neon_auth.user`
→ `subscriptions`, so a browser can no longer claim `"plus"`: the payload field
is still accepted by the guard and then ignored. An anonymous caller sending
`tier: "plus"` is answered by Groq as free.

The browser reaches Neon Auth through a same-origin proxy,
`routes/api/auth/[...path].ts` (Neon's `handleAuthProxyRequest`). Talking to
`*.neonauth.*.neon.tech` directly leaves the session cookie on Neon's host,
where /api/me and /api/ask never see it — every signed-in learner would be
served as anonymous. Through the proxy, the `__Secure-neon-auth.session_token`
cookie lives on this origin. It needs `NEON_AUTH_COOKIE_SECRET` (32+ chars).

A subscription entitles its owner while its paid period hasn't lapsed and its
status is `active` or `canceled` (`isEntitled`). That covers both directions:
cancelling mid-month keeps access until the period ends, and a stale "active" row
whose period passed does not keep giving away Claude.

Usage is metered in `usage_counters` for signed-in users — durable across
restarts and instances, incremented with an atomic upsert so two concurrent
requests can't both spend the last unit. Anonymous visitors keep the in-memory
counter, which resets on deploy; that is the best available without an identity.
They are counted per `lp_visitor` cookie, so learners behind one campus NAT or
carrier CGNAT each get their own allowance, and each IP is capped at
`ANON_IP_CEILING_MULTIPLIER` times the free allowance, because the cookie is
client-controlled. The IP comes from `clientKey`, which trusts X-Forwarded-For
only as far as `TRUSTED_PROXY_HOPS` says a proxy wrote it, and otherwise uses
the socket address.

A refund (a model call that failed before streaming) undoes the exact charge
`consumeQuotaFor` reports, meaning the same store and the same day, so a charge that
fell back to memory never comes off the database counter.

If `DATABASE_URL` is unset the app still runs: everyone is free, and metering
falls back to memory. A database outage degrades the same way rather than taking
the tutor down.

Schema lives in the Neon project `learnphilosophy` (`subscriptions`,
`payment_events`, `usage_counters`). `payment_events` has a unique
`(provider, event_id)` index so webhook replays are idempotent — providers retry,
and a retry must not extend a subscription twice.

### Signing in

`components/AuthPanel.tsx` opens inside the global chat bar, next to the plan
panel — an account is what a paid plan attaches to, not a wall in front of the
tutor. Anonymous visitors keep working on the free plan.

Email + password and Google are both live (Managed Better Auth, with Neon's
shared Google credentials — swap in your own before launch). Email verification
is off, so signing up works without waiting for a message.

`GET /api/me` is what the UI believes: signed-in state, email, tier, and today's
question count. **The browser keeps no plan state of its own.** `lib/plus.ts`
used to read localStorage; it now derives everything from `/api/me`, because a
remembered tier would be a claim the client has no standing to make.

The auth SDK (~320 kB) is imported on demand rather than at module load: reading
the plan is a plain fetch, and the SDK is only needed the moment someone signs
in. It lands in its own chunk, so the initial page load is unaffected.

With `VITE_NEON_AUTH_URL` unset the panel says accounts aren't configured and the
rest of the app is unchanged — verified against a production server started with
neither that variable nor `DATABASE_URL`.
