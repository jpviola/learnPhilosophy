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

/**
 * Where a unit was spent, so a refund undoes exactly that charge — not a
 * different store, and not a different day's counter.
 */
export type Charge =
  | { store: "db"; day: string }
  | { store: "memory"; day: string; keys: string[] };

export interface QuotaVerdict {
  ok: boolean;
  used: number;
  limit: number;
  remaining: number;
  /** Present when a unit was spent. */
  charge?: Charge;
}

/**
 * Anonymous visitors are counted per `lp_visitor` cookie, so learners sharing a
 * campus network or a carrier's CGNAT each get their own allowance. The cookie
 * is client-controlled, so each IP is also capped at this many times the free
 * allowance: a script that sends a fresh cookie per request stops there.
 */
export const ANON_IP_CEILING_MULTIPLIER = 10;

function limitFor(tier: Tier, meter: Meter): number {
  const limits = limitsFor(tier);
  return meter === "questions" ? limits.questionsPerDay : limits.translationsPerDay;
}

function verdictFor(used: number, limit: number): QuotaVerdict {
  return { ok: used < limit, used, limit, remaining: Math.max(0, limit - used) };
}

/** Reads usage without spending any — and without creating a bucket. */
export function peekQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  return verdictFor(readBucket(key)?.counts[meter] ?? 0, limitFor(tier, meter));
}

/** Spends one unit against `limit`, or nothing. Returns the new count, or undefined if refused. */
function spend(key: string, limit: number, meter: Meter): number | undefined {
  const bucket = writableBucket(key);
  if (bucket.counts[meter] >= limit) return undefined;
  bucket.counts[meter] += 1;
  return bucket.counts[meter];
}

/** Spends one unit if the quota allows it. Returns the verdict either way. */
export function consumeQuota(key: string, tier: Tier, meter: Meter): QuotaVerdict {
  const limit = limitFor(tier, meter);
  const used = spend(key, limit, meter);
  if (used === undefined) return { ok: false, used: limit, limit, remaining: 0 };
  return {
    ok: true,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    charge: { store: "memory", day: today(), keys: [key] },
  };
}

/**
 * Gives back one unit spent by `consumeQuota` — for work that never happened.
 * Only `day`'s counter is touched: a unit charged before midnight must not come
 * off the next day's count.
 */
export function refundQuota(key: string, meter: Meter, day: string = today()): void {
  const bucket = buckets.get(key);
  if (bucket && bucket.day === day && bucket.counts[meter] > 0) bucket.counts[meter] -= 1;
}

/** Test seam. */
export function resetQuotas(): void {
  buckets.clear();
}

// ── Anonymous visitors, under the per-IP ceiling ─────────────

export interface QuotaIdentity {
  userId?: string;
  quotaKey: string;
  /** Anonymous only: the IP key whose ceiling also applies. */
  ceilingKey?: string;
}

function ipCeiling(tier: Tier, meter: Meter): number {
  return limitFor(tier, meter) * ANON_IP_CEILING_MULTIPLIER;
}

function peekMemory(identity: QuotaIdentity, tier: Tier, meter: Meter): QuotaVerdict {
  const own = peekQuota(identity.quotaKey, tier, meter);
  if (!identity.ceilingKey || !own.ok) return own;
  const ipUsed = readBucket(identity.ceilingKey)?.counts[meter] ?? 0;
  return ipUsed < ipCeiling(tier, meter) ? own : { ...own, ok: false, remaining: 0 };
}

function consumeMemory(identity: QuotaIdentity, tier: Tier, meter: Meter): QuotaVerdict {
  const own = consumeQuota(identity.quotaKey, tier, meter);
  if (!own.ok || !identity.ceilingKey) return own;

  if (spend(identity.ceilingKey, ipCeiling(tier, meter), meter) === undefined) {
    // The IP is spent: the visitor's own unit must not be charged for a refusal.
    refundQuota(identity.quotaKey, meter);
    return { ok: false, used: own.limit, limit: own.limit, remaining: 0 };
  }
  return {
    ...own,
    charge: { store: "memory", day: today(), keys: [identity.quotaKey, identity.ceilingKey] },
  };
}

// ── Durable counters, for signed-in users ────────────────────

/** Reads usage without spending any. */
export async function peekQuotaFor(
  identity: QuotaIdentity,
  tier: Tier,
  meter: Meter
): Promise<QuotaVerdict> {
  if (!identity.userId || !databaseConfigured()) {
    return peekMemory(identity, tier, meter);
  }

  const limit = limitFor(tier, meter);
  try {
    const rows = (await sql()`
      select count from usage_counters
      where user_id = ${identity.userId} and day = current_date and meter = ${meter}
    `) as unknown as { count: number }[];

    return verdictFor(rows[0]?.count ?? 0, limit);
  } catch (err) {
    console.error("[quota] database read failed, falling back to memory:", err);
    return peekMemory(identity, tier, meter);
  }
}

/**
 * Spends one unit against the database, atomically. The upsert returns the new
 * count, so two concurrent requests can't both slip past the last unit — which
 * an in-memory read-then-write can.
 *
 * Falls back to the in-memory counter if the database is unreachable: a metering
 * outage should slow nobody down, and the rate limiter still applies. The
 * verdict's `charge` records which store was used, for `refundQuotaFor`.
 */
export async function consumeQuotaFor(
  identity: QuotaIdentity,
  tier: Tier,
  meter: Meter
): Promise<QuotaVerdict> {
  if (!identity.userId || !databaseConfigured()) {
    return consumeMemory(identity, tier, meter);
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
      returning count, day::text as day
    `) as unknown as { count: number; day: string }[];

    if (rows.length > 0) {
      const { count: used, day } = rows[0];
      return { ok: true, used, limit, remaining: Math.max(0, limit - used), charge: { store: "db", day } };
    }

    // Nothing was updated: the allowance is already spent.
    return { ok: false, used: limit, limit, remaining: 0 };
  } catch (err) {
    console.error("[quota] database metering failed, falling back to memory:", err);
    return consumeMemory(identity, tier, meter);
  }
}

/**
 * Undoes a `consumeQuotaFor` whose model call failed before producing anything,
 * so a provider outage doesn't burn the learner's daily allowance. Charging
 * first and refunding on failure (rather than charging on success) keeps the
 * atomic guard against concurrent requests taking the last unit.
 *
 * Takes the verdict's `charge`, so the unit goes back to the store and the day
 * it was taken from — never to a database counter it wasn't charged against.
 */
export async function refundQuotaFor(
  identity: QuotaIdentity,
  meter: Meter,
  charge: Charge | undefined
): Promise<void> {
  if (!charge) return;
  if (charge.store === "memory") {
    for (const key of charge.keys) refundQuota(key, meter, charge.day);
    return;
  }
  if (!identity.userId) return;
  try {
    await sql()`
      update usage_counters set count = count - 1
      where user_id = ${identity.userId} and day = ${charge.day}::date and meter = ${meter}
        and count > 0
    `;
  } catch (err) {
    // The unit stays spent: one lost question is better than a refund to a
    // counter it was never charged against.
    console.error("[quota] database refund failed:", err);
  }
}
