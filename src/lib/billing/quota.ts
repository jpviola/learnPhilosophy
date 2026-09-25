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

/**
 * Drops entries from previous days. Without this the map grows one key per
 * visitor forever — and /api/me touches it on every page view, so it grows
 * fast. Called on writes only; reads must not create work or entries.
 */
function evictStaleBuckets(day: string): void {
  for (const [key, bucket] of buckets) {
    if (bucket.day !== day) buckets.delete(key);
  }
}

function readBucket(key: string): Bucket | undefined {
  const bucket = buckets.get(key);
  return bucket && bucket.day === today() ? bucket : undefined;
}

function writableBucket(key: string): Bucket {
  const day = today();
  const existing = buckets.get(key);
  if (existing && existing.day === day) return existing;
  if (existing) evictStaleBuckets(day);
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

/** Reads usage without spending any — and without creating a bucket. */
export function peekQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  const limit = limitFor(tier, meter);
  const used = readBucket(key)?.counts[meter] ?? 0;
  return { ok: used < limit, used, limit, remaining: Math.max(0, limit - used) };
}

/** Spends one unit if the quota allows it. Returns the verdict either way. */
export function consumeQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  const limit = limitFor(tier, meter);
  const bucket = writableBucket(key);
  const used = bucket.counts[meter];
  if (used >= limit) {
    return { ok: false, used, limit, remaining: 0 };
  }
  bucket.counts[meter] = used + 1;
  return { ok: true, used: used + 1, limit, remaining: limit - used - 1 };
}

/** Gives back one unit spent by `consumeQuota` — for work that never happened. */
export function refundQuota(key: string, meter: Meter): void {
  const bucket = readBucket(key);
  if (bucket && bucket.counts[meter] > 0) bucket.counts[meter] -= 1;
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
    // The `where` on the conflict branch is what makes a refusal cost nothing:
    // once the count reaches the limit the update matches no row, so a rejected
    // request can't push `used` past `limit`. Same contract as the in-memory
    // counter, and still atomic — two concurrent requests can't both take the
    // last unit.
    const rows = (await sql()`
      insert into usage_counters (user_id, day, meter, count)
      values (${identity.userId}, current_date, ${meter}, 1)
      on conflict (user_id, day, meter)
      do update set count = usage_counters.count + 1
      where usage_counters.count < ${limit}
      returning count
    `) as unknown as { count: number }[];

    if (rows.length > 0) {
      const used = rows[0].count;
      return { ok: true, used, limit, remaining: Math.max(0, limit - used) };
    }

    // Nothing was updated: the allowance is already spent.
    return { ok: false, used: limit, limit, remaining: 0 };
  } catch (err) {
    console.error("[quota] database metering failed, falling back to memory:", err);
    return consumeQuota(identity.quotaKey, tier, meter);
  }
}

/**
 * Undoes a `consumeQuotaFor` whose model call failed before producing anything,
 * so a provider outage doesn't burn the learner's daily allowance. Charging
 * first and refunding on failure (rather than charging on success) keeps the
 * atomic guard against concurrent requests taking the last unit.
 */
export async function refundQuotaFor(
  identity: { userId?: string; quotaKey: string },
  meter: Meter
): Promise<void> {
  if (!identity.userId || !databaseConfigured()) {
    refundQuota(identity.quotaKey, meter);
    return;
  }
  try {
    await sql()`
      update usage_counters set count = count - 1
      where user_id = ${identity.userId} and day = current_date and meter = ${meter}
        and count > 0
    `;
  } catch (err) {
    // The consume may itself have fallen back to memory; refund there too.
    console.error("[quota] database refund failed:", err);
    refundQuota(identity.quotaKey, meter);
  }
}
