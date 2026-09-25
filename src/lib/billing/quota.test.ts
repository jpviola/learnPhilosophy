import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { consumeQuota, peekQuota, refundQuota, resetQuotas } from "./quota";
import { limitsFor } from "./tiers";

const FREE_QUESTIONS = limitsFor("free").questionsPerDay;

beforeEach(resetQuotas);
afterEach(() => vi.useRealTimers());

describe("consumeQuota", () => {
  it("allows exactly the plan's allowance, then refuses", () => {
    for (let i = 1; i <= FREE_QUESTIONS; i++) {
      const verdict = consumeQuota("ip-a", "free", "questions");
      expect(verdict.ok, `question ${i}`).toBe(true);
      expect(verdict.used).toBe(i);
    }
    const refused = consumeQuota("ip-a", "free", "questions");
    expect(refused.ok).toBe(false);
    expect(refused.remaining).toBe(0);
  });

  it("does not spend anything once refused", () => {
    for (let i = 0; i < FREE_QUESTIONS + 5; i++) consumeQuota("ip-b", "free", "questions");
    expect(peekQuota("ip-b", "free", "questions").used).toBe(FREE_QUESTIONS);
  });

  it("meters questions and translations separately", () => {
    for (let i = 0; i < FREE_QUESTIONS; i++) consumeQuota("ip-c", "free", "questions");
    expect(consumeQuota("ip-c", "free", "questions").ok).toBe(false);
    expect(consumeQuota("ip-c", "free", "translations").ok).toBe(true);
  });

  it("keeps separate counters per client", () => {
    for (let i = 0; i < FREE_QUESTIONS; i++) consumeQuota("ip-d", "free", "questions");
    expect(consumeQuota("ip-d", "free", "questions").ok).toBe(false);
    expect(consumeQuota("ip-e", "free", "questions").ok).toBe(true);
  });

  it("gives Plus a larger allowance on the same key", () => {
    for (let i = 0; i < FREE_QUESTIONS; i++) consumeQuota("ip-f", "free", "questions");
    // Same client, richer plan: the free cap no longer applies.
    expect(consumeQuota("ip-f", "plus", "questions").ok).toBe(true);
  });

  it("resets when the day changes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-10T12:00:00Z"));
    for (let i = 0; i < FREE_QUESTIONS; i++) consumeQuota("ip-g", "free", "questions");
    expect(consumeQuota("ip-g", "free", "questions").ok).toBe(false);

    vi.setSystemTime(new Date("2026-09-11T00:05:00Z"));
    const nextDay = consumeQuota("ip-g", "free", "questions");
    expect(nextDay.ok).toBe(true);
    expect(nextDay.used).toBe(1);
  });
});

describe("peekQuota", () => {
  // /api/me peeks on every page view; if that created a bucket per visitor the
  // map would grow without bound.
  it("does not create a bucket for a key it has never seen", () => {
    const verdict = peekQuota("never-seen", "free", "questions");
    expect(verdict.used).toBe(0);
    expect(verdict.ok).toBe(true);
    // Spending once must still start from zero, proving the peek recorded nothing.
    expect(consumeQuota("never-seen", "free", "questions").used).toBe(1);
  });

  it("reports usage without spending any", () => {
    consumeQuota("ip-h", "free", "questions");
    const first = peekQuota("ip-h", "free", "questions");
    const second = peekQuota("ip-h", "free", "questions");
    expect(first.used).toBe(1);
    expect(second.used).toBe(1);
    expect(first.remaining).toBe(FREE_QUESTIONS - 1);
  });
});

describe("refundQuota", () => {
  it("gives back a unit spent on a failed call", () => {
    consumeQuota("ip-r", "free", "questions");
    consumeQuota("ip-r", "free", "questions");
    refundQuota("ip-r", "questions");
    expect(peekQuota("ip-r", "free", "questions").used).toBe(1);
  });

  it("never drives usage below zero or creates a bucket", () => {
    refundQuota("ip-none", "questions");
    expect(peekQuota("ip-none", "free", "questions").used).toBe(0);
    consumeQuota("ip-z", "free", "questions");
    refundQuota("ip-z", "questions");
    refundQuota("ip-z", "questions");
    expect(peekQuota("ip-z", "free", "questions").used).toBe(0);
  });
});
