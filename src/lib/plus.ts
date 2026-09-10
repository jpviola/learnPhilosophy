import { createSignal } from "solid-js";
import { isServer } from "solid-js/web";
import { DEFAULT_TIER, limitsFor, type Tier } from "~/lib/billing/tiers";

// Client-side plan state. Like the rest of the learner's data this lives in
// localStorage, which means it is a *preference*, not an entitlement: the server
// treats the tier as advisory and enforces its own daily quota. Wiring real
// accounts is what turns this into something that can be sold.

const TIER_KEY = "lp_tier";
const USAGE_KEY = "lp_usage";

const [tier, setTierSignal] = createSignal<Tier>(DEFAULT_TIER);
export { tier };

interface Usage {
  day: string;
  questions: number;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function readUsage(): Usage {
  if (isServer) return { day: today(), questions: 0 };
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Usage) : null;
    if (parsed && parsed.day === today()) return parsed;
  } catch {
    /* unreadable storage — start the day fresh */
  }
  return { day: today(), questions: 0 };
}

const [usage, setUsage] = createSignal<Usage>({ day: today(), questions: 0 });
export { usage };

/** Loads the persisted plan and today's usage. Call once on the client. */
export function hydratePlus(): void {
  if (isServer) return;
  const stored = localStorage.getItem(TIER_KEY);
  if (stored === "free" || stored === "plus") setTierSignal(stored);
  setUsage(readUsage());
}

export function setTier(next: Tier): void {
  setTierSignal(next);
  if (isServer) return;
  try {
    localStorage.setItem(TIER_KEY, next);
  } catch {
    /* storage unavailable — the plan just won't persist */
  }
}

/** Counts a question against today's allowance. */
export function recordQuestionUsage(): void {
  const current = readUsage();
  const next = { day: current.day, questions: current.questions + 1 };
  setUsage(next);
  if (isServer) return;
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(next));
  } catch {
    /* non-fatal */
  }
}

export function questionsLimit(): number {
  return limitsFor(tier()).questionsPerDay;
}

export function questionsLeft(): number {
  return Math.max(0, questionsLimit() - usage().questions);
}

/** True while the learner is close enough to the cap to be worth telling. */
export function runningLow(): boolean {
  return tier() === "free" && questionsLeft() <= 3;
}
