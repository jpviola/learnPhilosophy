# Compiled knowledge base

Sources live in `raw/`; the `knowledge-compiler` agent (`.claude/agents/`) compiles
them into topics in `src/content/topics/` (which feed the ontology + graph + tutor
RAG). `npm run knowledge` regenerates the master index `topics/_index.md` (skipped
by the content loader), the metadata `topics-meta.json`, and
`outputs/health-check-*.md` flagging broken `relatedTopics`, orphans, and missing
frontmatter. **Run it after any topic change** and fix what it flags. See
`docs/knowledge-base.md`.
