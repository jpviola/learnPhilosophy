import { limitsFor, type Tier } from "./tiers";
import { sql, databaseConfigured } from "~/lib/db";

// Daily usage counters.
//
// Signed-in users are metered in Postgres (`usage_counters`), so the count
// survives restarts and holds across instances. Anonymous visitors fall back to
// the process-local map below, which is the best available without an identity —
// it resets on deploy, which is an acceptable leak for a free tier.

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

// ── Durable counters, for signed-in users ────────────────────

/** Reads a signed-in user's usage without spending any. */
export async function peekQuotaFor(
  identity: { userId?: string; quotaKey: string },
  tier: Tier,
  meter: Meter
): Promise<QuotaVerdict> {
  if (!identity.userId || !databaseConfigured()) {
    return peekQuota(identity.quotaKey, tier, meter);
  }

  const limit = limitFor(tier, meter);
  try {
    const rows = (await sql()`
      select count from usage_counters
      where user_id = ${identity.userId} and day = current_date and meter = ${meter}
    `) as unknown as { count: number }[];

    const used = rows[0]?.count ?? 0;
    return { ok: used < limit, used, limit, remaining: Math.max(0, limit - used) };
  } catch (err) {
    console.error("[quota] database read failed, falling back to memory:", err);
    return peekQuota(identity.quotaKey, tier, meter);
  }
}

/**
 * Spends one unit against the database, atomically. The upsert returns the new
 * count, so two concurrent requests can't both slip past the last unit — which
 * an in-memory read-then-write can.
 *
 * Falls back to the in-memory counter if the database is unreachable: a metering
 * outage should slow nobody down, and the rate limiter still applies.
 */
export async function consumeQuotaFor(
  identity: { userId?: string; quotaKey: string },
  tier: Tier,
  meter: Meter
): Promise<QuotaVerdict> {
  if (!identity.userId || !databaseConfigured()) {
    return consumeQuota(identity.quotaKey, tier, meter);
  }

  const limit = limitFor(tier, meter);
  try {
    const rows = (await sql()`
      insert into usage_counters (user_id, day, meter, count)
      values (${identity.userId}, current_date, ${meter}, 1)
      on conflict (user_id, day, meter)
      do update set count = usage_counters.count + 1
      returning count
    `) as unknown as { count: number }[];

    const used = rows[0]?.count ?? 1;
    return { ok: used <= limit, used, limit, remaining: Math.max(0, limit - used) };
  } catch (err) {
    console.error("[quota] database metering failed, falling back to memory:", err);
    return consumeQuota(identity.quotaKey, tier, meter);
  }
}
