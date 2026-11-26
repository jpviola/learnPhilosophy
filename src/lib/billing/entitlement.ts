import { sql, databaseConfigured } from "~/lib/db";
import { DEFAULT_TIER, type Tier } from "./tiers";

// Server-side entitlement. This is what replaced the tier the client used to
// claim: the plan now comes from the session's user and their subscription row,
// so a browser can no longer talk itself into Claude.
//
// Anonymous visitors are still served — as free. Signing in is what makes a
// paid plan possible, not what makes the tutor work.

export interface Identity {
  /** Neon Auth user id, or undefined for an anonymous visitor. */
  userId?: string;
  email?: string;
  tier: Tier;
  /** Key the daily quota is counted against: the user when known, else the visitor cookie. */
  quotaKey: string;
  /** Anonymous only: the IP whose ceiling also caps the quota. */
  ceilingKey?: string;
  /** True when a subscription row says the plan is paid and current. */
  subscriptionActive: boolean;
}

/**
 * Neon Auth's session cookie (`NEON_AUTH_SESSION_COOKIE_NAME`), re-issued on
 * this origin by the /api/auth proxy. Not Better Auth's default
 * `better-auth.session_token` — Neon prefixes its own.
 */
const SESSION_COOKIE = /(?:^|;\s*)__Secure-neon-auth\.session_token=([^;]+)/;

/** Exported for tests: pulls the session token out of a Cookie header. */
export function sessionTokenFromCookie(cookie: string | null): string | undefined {
  if (!cookie) return undefined;
  const match = cookie.match(SESSION_COOKIE);
  if (!match) return undefined;
  try {
    // Better Auth signs the cookie as "<token>.<signature>"; the token is the
    // part stored in neon_auth.session.
    return decodeURIComponent(match[1]).split(".")[0] || undefined;
  } catch {
    // A malformed percent-escape (`%zz`) makes decodeURIComponent throw. The
    // visitor is simply not signed in — this must never surface as a 500 that
    // persists until they clear their cookies.
    return undefined;
  }
}

/**
 * Whether a subscription row entitles its owner to Plus right now. Exported for
 * tests because this is the decision that costs money when it is wrong.
 */
export function isEntitled(
  row: { tier: string | null; status: string | null; current_period_end: string | null },
  now: Date = new Date()
): boolean {
  if (row.tier !== "plus") return false;
  const inPeriod = row.current_period_end
    ? new Date(row.current_period_end).getTime() > now.getTime()
    : undefined;
  // A plan cancelled mid-month keeps working until the period it paid for ends;
  // an active plan whose period lapsed does not.
  if (row.status === "active") return inPeriod ?? true;
  if (row.status === "canceled") return inPeriod ?? false;
  return false;
}

interface SessionRow {
  userId: string;
  email: string | null;
  tier: string | null;
  status: string | null;
  current_period_end: string | null;
}

/**
 * Resolves who is asking and what they are entitled to, in one query against
 * the session, the user, and their subscription.
 */
export async function resolveIdentity(
  request: Request,
  visitor: { key: string; ceilingKey?: string }
): Promise<Identity> {
  const anonymous: Identity = {
    tier: DEFAULT_TIER,
    quotaKey: visitor.key,
    ceilingKey: visitor.ceilingKey,
    subscriptionActive: false,
  };

  const token = sessionTokenFromCookie(request.headers.get("cookie"));
  if (!token || !databaseConfigured()) return anonymous;

  try {
    const rows = (await sql()`
      select
        s."userId"::text as "userId",
        u.email          as email,
        sub.tier         as tier,
        sub.status       as status,
        sub.current_period_end::text as current_period_end
      from neon_auth.session s
      join neon_auth."user" u on u.id = s."userId"
      left join subscriptions sub on sub.user_id = s."userId"::text
      where s.token = ${token}
        and s."expiresAt" > now()
        and coalesce(u.banned, false) = false
      limit 1
    `) as unknown as SessionRow[];

    const row = rows[0];
    if (!row) return anonymous;

    const entitled = isEntitled(row);
    return {
      userId: row.userId,
      email: row.email ?? undefined,
      tier: entitled ? "plus" : DEFAULT_TIER,
      quotaKey: `user:${row.userId}`,
      subscriptionActive: entitled,
    };
  } catch (err) {
    // A database hiccup must not take the tutor down: serve the free plan.
    console.error("[entitlement] lookup failed, serving free tier:", err);
    return anonymous;
  }
}

/** Upserts what a payment webhook decided. The only writer of `subscriptions`. */
export async function grantSubscription(input: {
  userId: string;
  tier: Tier;
  status: "active" | "canceled" | "past_due" | "inactive";
  provider: "mercadopago" | "lemonsqueezy";
  providerSubscriptionId: string;
  currency: "ARS" | "USD";
  currentPeriodEnd: Date | null;
}): Promise<void> {
  await sql()`
    insert into subscriptions
      (user_id, tier, status, provider, provider_subscription_id, currency, current_period_end, updated_at)
    values
      (${input.userId}, ${input.tier}, ${input.status}, ${input.provider},
       ${input.providerSubscriptionId}, ${input.currency},
       ${input.currentPeriodEnd ? input.currentPeriodEnd.toISOString() : null}, now())
    on conflict (user_id) do update set
      tier = excluded.tier,
      status = excluded.status,
      provider = excluded.provider,
      provider_subscription_id = excluded.provider_subscription_id,
      currency = excluded.currency,
      -- A cancellation that doesn't say when it ends keeps the stored end: the
      -- month already paid for is not taken back. Only when that end belongs to
      -- this same subscription and was a paid-through date — inheriting it from
      -- another subscription, or from a past_due row, would turn "canceled" into
      -- days of Plus nobody paid for.
      current_period_end = case
        when excluded.status <> 'active'
         and excluded.current_period_end is null
         and subscriptions.status in ('active', 'canceled')
         and subscriptions.provider is not distinct from excluded.provider
         and subscriptions.provider_subscription_id is not distinct from excluded.provider_subscription_id
        then subscriptions.current_period_end
        else excluded.current_period_end
      end,
      updated_at = now()
    -- A user can hold more than one subscription (they paid in pesos, cancelled,
    -- then paid in dollars). An event about another subscription must not
    -- demote the one currently paying.
    where excluded.status = 'active'
       or (subscriptions.provider is not distinct from excluded.provider
           and subscriptions.provider_subscription_id is not distinct from excluded.provider_subscription_id)
       or subscriptions.status not in ('active', 'canceled')
       or subscriptions.current_period_end <= now()
  `;
}
