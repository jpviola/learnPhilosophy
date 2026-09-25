// What each plan gets. Pure data + pure functions so both the server (which
// enforces the quota) and the UI (which explains the plan) read the same source.
//
// Entitlement is enforced server-side: `billing/entitlement.ts` resolves the
// tier from the session and the `subscriptions` row, and the `tier` field in a
// request body is ignored. What is still missing is the payment webhook that
// writes that row — until it exists, `grantSubscription` has no caller and the
// checkout links are unset, so the UI says payment isn't live.

export const TIERS = ["free", "plus"] as const;
export type Tier = (typeof TIERS)[number];

export const DEFAULT_TIER: Tier = "free";

export interface TierLimits {
  /** Tutor answers per day, per client. */
  questionsPerDay: number;
  /** Topic translations per day — each one is a full-document model call. */
  translationsPerDay: number;
  /** Passages of grounding context the tutor is given. */
  retrievalPassages: number;
  /** Ceiling on answer length. */
  maxTokens: number;
  /** Provider this tier is served by, when its key is configured. */
  preferredProvider: "groq" | "anthropic";
  /**
   * Whether a failure of the preferred provider may fall through to Anthropic.
   * Off for free: when Groq is rate-limited (which a flood of free questions can
   * cause) free traffic would otherwise be billed at Claude prices.
   */
  fallbackToAnthropic: boolean;
}

export const TIER_LIMITS: Record<Tier, TierLimits> = {
  free: {
    questionsPerDay: 15,
    translationsPerDay: 2,
    retrievalPassages: 4,
    maxTokens: 1024,
    preferredProvider: "groq",
    fallbackToAnthropic: false,
  },
  plus: {
    // Not "unlimited": a ceiling that no honest learner reaches, but that caps
    // the damage of a leaked or shared entitlement.
    questionsPerDay: 300,
    translationsPerDay: 100,
    retrievalPassages: 8,
    maxTokens: 3072,
    preferredProvider: "anthropic",
    fallbackToAnthropic: true,
  },
};

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

export function limitsFor(tier: Tier): TierLimits {
  return TIER_LIMITS[tier] ?? TIER_LIMITS[DEFAULT_TIER];
}

// ── Pricing ──────────────────────────────────────────────────

export type Currency = "ARS" | "USD";

interface Price {
  currency: Currency;
  /** Regular monthly price, in whole currency units. */
  regular: number;
  /** Launch price. Kept explicit rather than computed, so a change to the
   *  discount can never silently produce a price nobody approved. */
  launch: number;
  symbol: string;
}

export const LAUNCH_DISCOUNT_PERCENT = 50;

export const PRICES: Record<Currency, Price> = {
  ARS: { currency: "ARS", regular: 6000, launch: 3000, symbol: "$" },
  USD: { currency: "USD", regular: 5, launch: 2.5, symbol: "US$" },
};

/** Argentina prices in pesos; everywhere else in dollars. */
export function defaultCurrency(locale: string): Currency {
  return locale === "es" ? "ARS" : "USD";
}

export function formatPrice(amount: number, currency: Currency, locale: string): string {
  const { symbol } = PRICES[currency];
  const decimals = Number.isInteger(amount) ? 0 : 2;
  return `${symbol}${amount.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Where "get Plus" sends the learner. Configured per currency; when unset there
 * is no checkout, and the UI must say so instead of pretending to sell.
 *
 * The user id travels with the checkout under the parameter each provider
 * echoes back on its webhook — `external_reference` for Mercado Pago,
 * `checkout[custom][user_id]` for Lemon Squeezy. Without it a completed payment
 * arrives with no way to tell whose subscription it is.
 */
export function checkoutUrl(currency: Currency, userId?: string): string | undefined {
  const configured =
    currency === "ARS"
      ? import.meta.env.VITE_CHECKOUT_URL_ARS
      : import.meta.env.VITE_CHECKOUT_URL_USD;
  if (!configured || !String(configured).trim()) return undefined;
  if (!userId) return String(configured);

  try {
    const url = new URL(String(configured));
    if (currency === "ARS") url.searchParams.set("external_reference", userId);
    else url.searchParams.set("checkout[custom][user_id]", userId);
    return url.toString();
  } catch {
    // A relative or malformed URL: send them there unchanged rather than not at
    // all, and let the webhook fall back to matching on email.
    return String(configured);
  }
}
