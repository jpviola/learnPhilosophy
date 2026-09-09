// Anthropic model selection in one place. Sonnet is the tier this project picked
// for the tutor: strong enough for philosophy, cheaper than Opus. Override with
// ANTHROPIC_MODEL (e.g. claude-opus-5) the same way NEBIUS_MODEL works.

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5";

export function anthropicModel(): string {
  return process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL;
}
