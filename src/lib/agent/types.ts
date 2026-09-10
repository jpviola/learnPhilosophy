import type { Locale } from "~/i18n/locale";
import type { Tier } from "~/lib/billing/tiers";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** How deep / how much jargon the tutor uses. */
export type LearnerLevel = "beginner" | "intermediate" | "advanced";
export const LEARNER_LEVELS: LearnerLevel[] = [
  "beginner",
  "intermediate",
  "advanced",
];

/** "explain" gives a direct answer; "socratic" guides with questions. */
export type TutorMode = "explain" | "socratic";
export const TUTOR_MODES: TutorMode[] = ["explain", "socratic"];

/**
 * What the browser sends to /api/ask. Deliberately minimal: the prompt context
 * (topic body, ontology, resources) is resolved server-side from `slug` — a
 * client must never be able to dictate the tutor's knowledge base.
 */
export interface AskPayload {
  question: string;
  /** Topic the learner is asking from. Omitted by the global chat bar. */
  slug?: string;
  history?: ChatMessage[];
  /** Language the tutor must answer in. Defaults to the project default locale. */
  locale?: Locale;
  /** Difficulty register for the answer. Defaults to "intermediate". */
  level?: LearnerLevel;
  /** Teaching style. Defaults to "explain". */
  mode?: TutorMode;
  /** Short summary of the learner's own history, used to personalize answers. */
  learnerContext?: string;
  /** Enable tool use (topic navigation + learning paths) for this turn. */
  tools?: boolean;
  /**
   * Plan the client claims. Advisory until there are accounts — see
   * `lib/billing/tiers.ts`. The server still applies its own daily quota.
   */
  tier?: Tier;
}

/** The topic context the server looks up for a turn. Never client-supplied. */
export interface TutorContext {
  topicName: string;
  topicDescription: string;
  topicCategory: string;
  topicBody?: string;
  ontologyContext?: string;
  resourceTitles: string[];
  /**
   * True when `topicBody` already holds selected passages (cross-topic
   * grounding) rather than a whole topic, so the pipeline skips its own
   * retrieval step instead of trimming an already-trimmed context.
   */
  bodyIsPassages?: boolean;
}

/** A resolved turn: the validated payload plus its server-resolved context. */
export interface AskRequest extends AskPayload, TutorContext {}
