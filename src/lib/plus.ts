import { me, refreshMe } from "~/lib/auth";
import { DEFAULT_TIER, type Tier } from "~/lib/billing/tiers";

// The plan as the UI sees it. Everything here reads from /api/me: the server
// decides the tier and counts the questions, so the browser only reports what
// it was told. Nothing is persisted locally — a stale localStorage value would
// just be a lie the UI tells itself.

export function tier(): Tier {
  return me().tier ?? DEFAULT_TIER;
}

export function signedIn(): boolean {
  return me().signedIn;
}

export function questionsLimit(): number {
  return me().questions.limit;
}

export function questionsLeft(): number {
  return me().questions.remaining;
}

/** True while the learner is close enough to the cap to be worth telling. */
export function runningLow(): boolean {
  return tier() === "free" && questionsLimit() > 0 && questionsLeft() <= 3;
}

/** Called after a turn so the counter shown matches what the server recorded. */
export function refreshUsage(): void {
  void refreshMe();
}
