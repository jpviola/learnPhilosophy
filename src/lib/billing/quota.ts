import { limitsFor, type Tier } from "./tiers";

// Daily usage counters, per client key. Process-local like the rate limiter —
// adequate for a single node, but a multi-instance deployment needs a shared
// store (KV/Redis), and a real account system should key on the user id rather
// than the IP.

export type Meter = "questions" | "translations";

interface Bucket {
  day: string;
  counts: Record<Meter, number>;
}

const buckets = new Map<string, Bucket>();

/** UTC day. Good enough for a daily reset; not a billing period. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function bucketFor(key: string): Bucket {
  const day = today();
  const existing = buckets.get(key);
  if (existing && existing.day === day) return existing;
  const fresh: Bucket = { day, counts: { questions: 0, translations: 0 } };
  buckets.set(key, fresh);
  return fresh;
}

export interface QuotaVerdict {
  ok: boolean;
  used: number;
  limit: number;
  remaining: number;
}

function limitFor(tier: Tier, meter: Meter): number {
  const limits = limitsFor(tier);
  return meter === "questions" ? limits.questionsPerDay : limits.translationsPerDay;
}

/** Reads usage without spending any. */
export function peekQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  const limit = limitFor(tier, meter);
  const used = bucketFor(key).counts[meter];
  return { ok: used < limit, used, limit, remaining: Math.max(0, limit - used) };
}

/** Spends one unit if the quota allows it. Returns the verdict either way. */
export function consumeQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  const limit = limitFor(tier, meter);
  const bucket = bucketFor(key);
  const used = bucket.counts[meter];
  if (used >= limit) {
    return { ok: false, used, limit, remaining: 0 };
  }
  bucket.counts[meter] = used + 1;
  return { ok: true, used: used + 1, limit, remaining: limit - used - 1 };
}

/** Test seam. */
export function resetQuotas(): void {
  buckets.clear();
}
