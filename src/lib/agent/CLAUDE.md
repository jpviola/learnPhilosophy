# Agent tools

- `tools/registry.ts` — the tools the tutor can call: `search_topics`,
  `get_topic_content` (reads a topic's relevant passages — this is what lets the
  agent answer from the library instead of from memory), `get_related_topics`,
  `build_learning_path`. Server-only: it reads markdown bodies.
- `tools/topic-tools.ts` — `getRelatedTopics`, `buildLearningPath` over the topic
  graph + ontology.
- `quiz.ts` — deterministic MCQ generation (no randomness → SSR-safe).
- Rendered by `components/{LearningPath,Quiz}.tsx` on the topic page.
- Keep these functions pure and deterministic; they're the seam for LLM
  function-calling later.
