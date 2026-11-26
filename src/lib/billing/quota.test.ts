import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  ANON_IP_CEILING_MULTIPLIER,
  consumeQuota,
  consumeQuotaFor,
  peekQuota,
  peekQuotaFor,
  refundQuota,
  refundQuotaFor,
  resetQuotas,
} from "./quota";
import { limitsFor } from "./tiers";

const db = vi.hoisted(() => ({
  configured: false,
  fail: false,
  day: "2026-09-10",
  queries: [] as { text: string; values: unknown[] }[],
}));

vi.mock("~/lib/db", () => ({
  databaseConfigured: () => db.configured,
  sql: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ");
    db.queries.push({ text, values });
    if (db.fail) return Promise.reject(new Error("connection reset"));
    if (text.includes("insert into usage_counters")) return Promise.resolve([{ count: 1, day: db.day }]);
    return Promise.resolve([]);
  },
}));

const FREE_QUESTIONS = limitsFor("free").questionsPerDay;
const IP_CEILING = FREE_QUESTIONS * ANON_IP_CEILING_MULTIPLIER;

beforeEach(() => {
  resetQuotas();
  db.configured = false;
  db.fail = false;
  db.queries = [];
});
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

describe("anonymous visitors: per-cookie allowance under a per-IP ceiling", () => {
  const visitor = (cookie: string, ip = "203.0.113.7") => ({ quotaKey: `visitor:${cookie}`, ceilingKey: `ip:${ip}` });

  // A campus network or a mobile carrier's CGNAT puts many learners behind one
  // address; keying on the IP alone gave all of them a single free allowance.
  it("gives visitors who share an IP their own allowance", async () => {
    for (const cookie of ["alice", "bruno", "carla"]) {
      for (let i = 0; i < FREE_QUESTIONS; i++) {
        expect((await consumeQuotaFor(visitor(cookie), "free", "questions")).ok).toBe(true);
      }
      expect((await consumeQuotaFor(visitor(cookie), "free", "questions")).ok).toBe(false);
    }
  });

  // The cookie is client-controlled: a script can send a fresh one per request.
  it("caps a client that clears its cookie at the IP ceiling", async () => {
    let granted = 0;
    for (let i = 0; i < IP_CEILING + 20; i++) {
      if ((await consumeQuotaFor(visitor(`fresh-${i}`), "free", "questions")).ok) granted++;
    }
    expect(granted).toBe(IP_CEILING);
  });

  it("spends nothing from the visitor when the IP ceiling refuses", async () => {
    for (let i = 0; i < IP_CEILING; i++) await consumeQuotaFor(visitor(`fill-${i}`), "free", "questions");
    expect((await consumeQuotaFor(visitor("late"), "free", "questions")).ok).toBe(false);
    expect(peekQuota("visitor:late", "free", "questions").used).toBe(0);
  });

  it("reports the allowance as spent when the IP ceiling is", async () => {
    for (let i = 0; i < IP_CEILING; i++) await consumeQuotaFor(visitor(`fill-${i}`), "free", "questions");
    const verdict = await peekQuotaFor(visitor("late"), "free", "questions");
    expect(verdict.ok).toBe(false);
    expect(verdict.remaining).toBe(0);
  });

  it("refunds both the visitor and the IP", async () => {
    const charged = await consumeQuotaFor(visitor("alice"), "free", "questions");
    await refundQuotaFor(visitor("alice"), "questions", charged.charge);
    expect(peekQuota("visitor:alice", "free", "questions").used).toBe(0);
    expect(peekQuota("ip:203.0.113.7", "free", "questions").used).toBe(0);
  });
});

describe("refundQuotaFor undoes exactly the charge that was made", () => {
  const user = { userId: "u1", quotaKey: "user:u1" };

  // If the charge fell back to memory, refunding the database would take a unit
  // the user never spent there — repeated failures become free questions.
  it("refunds memory, not the database, when the charge fell back to memory", async () => {
    db.configured = true;
    db.fail = true;
    const charged = await consumeQuotaFor(user, "free", "questions");
    expect(charged.ok).toBe(true);
    db.fail = false;
    db.queries = [];

    await refundQuotaFor(user, "questions", charged.charge);
    expect(db.queries).toHaveLength(0);
    expect(peekQuota("user:u1", "free", "questions").used).toBe(0);
  });

  it("refunds the database row of the day it charged", async () => {
    db.configured = true;
    db.day = "2026-09-10";
    const charged = await consumeQuotaFor(user, "free", "questions");
    db.queries = [];

    await refundQuotaFor(user, "questions", charged.charge);
    const [refund] = db.queries;
    expect(refund.text).toContain("update usage_counters");
    expect(refund.values).toContain("2026-09-10");
    expect(refund.text).not.toContain("current_date");
  });

  it("does not refund the next day's memory counter for a charge made before midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-10T23:59:50Z"));
    const anon = { quotaKey: "visitor:night" };
    const charged = await consumeQuotaFor(anon, "free", "questions");

    vi.setSystemTime(new Date("2026-09-11T00:00:10Z"));
    await consumeQuotaFor(anon, "free", "questions");
    await refundQuotaFor(anon, "questions", charged.charge);
    expect(peekQuota("visitor:night", "free", "questions").used).toBe(1);
  });

  it("refunds nothing when there was no charge", async () => {
    db.configured = true;
    await refundQuotaFor(user, "questions", undefined);
    expect(db.queries).toHaveLength(0);
  });
});
