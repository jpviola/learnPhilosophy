// What each plan gets. Pure data + pure functions so both the server (which
// enforces the quota) and the UI (which explains the plan) read the same source.
//
// ⚠ Entitlement is NOT enforceable yet. The app has no accounts: the tier
// travels in the request body, so anyone can claim "plus". Everything here is
// the shape of the product, ready for a real auth + payment layer to sit behind
// `resolveTier` in `src/routes/api/ask.ts`. Until then the only hard limit is
// the per-IP daily quota, which applies to both tiers.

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
}

export const TIER_LIMITS: Record<Tier, TierLimits> = {
  free: {
    questionsPerDay: 15,
    translationsPerDay: 2,
    retrievalPassages: 4,
    maxTokens: 1024,
    preferredProvider: "groq",
  },
  plus: {
    // Not "unlimited": a ceiling that no honest learner reaches, but that caps
    // the damage of a leaked or shared entitlement.
    questionsPerDay: 300,
    translationsPerDay: 100,
    retrievalPassages: 8,
    maxTokens: 3072,
    preferredProvider: "anthropic",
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
 */
export function checkoutUrl(currency: Currency): string | undefined {
  const url =
    currency === "ARS"
      ? import.meta.env.VITE_CHECKOUT_URL_ARS
      : import.meta.env.VITE_CHECKOUT_URL_USD;
  return url && String(url).trim() ? String(url) : undefined;
}
