import { getTopicBySlug } from "~/lib/topics";
import { getTopicBody } from "~/lib/content-body";
import { buildOntologyPromptContext } from "~/lib/ontology";
import { searchCorpus, formatPassages } from "~/lib/retrieval/corpus";
import { serverT } from "~/i18n/server";
import type { Locale } from "~/i18n/locale";
import type { AskPayload, AskRequest, TutorContext } from "./types";
import type { Tier } from "~/lib/billing/tiers";

// Resolves the grounding context for a turn from the topic library. This runs
// server-side only: the browser sends a slug, never the knowledge base itself,
// so no caller can dictate what the tutor treats as source material.

// How many passages ground an untethered question. Four keeps the prompt small
// while usually spanning two or three topics.
const CORPUS_PASSAGES = 4;

/**
 * Context for the global chat bar, which is not scoped to a single topic. It is
 * grounded by searching the whole library for passages relevant to the question,
 * so an untethered chat answers from the knowledge base rather than from whatever
 * the model happens to remember.
 */
function generalContext(locale: Locale, question: string): TutorContext {
  const passages = searchCorpus(question, CORPUS_PASSAGES);
  return {
    topicName: serverT(locale, "chat.generalTopic"),
    topicDescription: serverT(locale, "chat.generalDescription"),
    topicCategory: "Philosophy",
    topicBody: passages.length > 0 ? formatPassages(passages) : undefined,
    bodyIsPassages: true,
    resourceTitles: [],
  };
}

/** Looks up a topic's context. An unknown slug degrades to the general context. */
export function resolveTutorContext(
  slug: string | undefined,
  locale: Locale,
  question: string
): TutorContext {
  const topic = slug ? getTopicBySlug(slug) : undefined;
  if (!topic) return generalContext(locale, question);

  return {
    topicName: topic.name,
    topicDescription: topic.description || topic.tagline,
    topicCategory: topic.category,
    topicBody: getTopicBody(topic.slug),
    ontologyContext: buildOntologyPromptContext(topic),
    resourceTitles: topic.resources.map((r) => r.title),
  };
}

/**
 * Combines a validated payload with its server-resolved topic context. Payload
 * fields are copied one by one on purpose: spreading the parsed JSON would carry
 * over any extra property a caller invented (a hand-rolled `topicBody`, say)
 * into the prompt, since TypeScript can't strip what it never saw.
 */
export function resolveAskRequest(
  payload: AskPayload,
  locale: Locale,
  /**
   * Plan resolved server-side. Required on purpose: a default of
   * `payload.tier` would let a forgetful caller re-open client-claimed Plus,
   * which is exactly the hole this function exists to close.
   */
  tier: Tier
): AskRequest {
  return {
    question: payload.question,
    slug: payload.slug,
    history: payload.history,
    level: payload.level,
    mode: payload.mode,
    learnerContext: payload.learnerContext,
    tools: payload.tools,
    tier,
    locale,
    ...resolveTutorContext(payload.slug, locale, payload.question),
  };
}
