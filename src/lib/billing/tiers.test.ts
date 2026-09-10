import { describe, it, expect } from "vitest";
import {
  TIERS,
  DEFAULT_TIER,
  TIER_LIMITS,
  PRICES,
  LAUNCH_DISCOUNT_PERCENT,
  isTier,
  limitsFor,
  defaultCurrency,
  formatPrice,
} from "./tiers";

describe("tiers", () => {
  it("defaults to the free plan", () => {
    expect(DEFAULT_TIER).toBe("free");
  });

  it("recognises only real tiers", () => {
    expect(isTier("free")).toBe(true);
    expect(isTier("plus")).toBe(true);
    for (const bogus of ["premium", "PLUS", "", null, 1, {}]) {
      expect(isTier(bogus)).toBe(false);
    }
  });

  it("falls back to free limits for an unknown tier", () => {
    expect(limitsFor("nope" as never)).toEqual(TIER_LIMITS.free);
  });

  it("gives Plus more of everything that costs money", () => {
    const free = limitsFor("free");
    const plus = limitsFor("plus");
    expect(plus.questionsPerDay).toBeGreaterThan(free.questionsPerDay);
    expect(plus.translationsPerDay).toBeGreaterThan(free.translationsPerDay);
    expect(plus.retrievalPassages).toBeGreaterThan(free.retrievalPassages);
    expect(plus.maxTokens).toBeGreaterThan(free.maxTokens);
  });

  it("routes Plus to Claude and free to Groq", () => {
    expect(limitsFor("plus").preferredProvider).toBe("anthropic");
    expect(limitsFor("free").preferredProvider).toBe("groq");
  });

  it("caps Plus rather than promising 'unlimited'", () => {
    expect(Number.isFinite(limitsFor("plus").questionsPerDay)).toBe(true);
  });

  it("defines limits for every declared tier", () => {
    for (const tier of TIERS) expect(TIER_LIMITS[tier]).toBeDefined();
  });
});

describe("pricing", () => {
  // The launch price is written down, not computed — but it still has to be the
  // discount the UI claims, or the badge is a lie.
  it.each(["ARS", "USD"] as const)("%s launch price matches the advertised discount", (currency) => {
    const { regular, launch } = PRICES[currency];
    expect(launch).toBeCloseTo(regular * (1 - LAUNCH_DISCOUNT_PERCENT / 100), 2);
  });

  it("prices Argentina in pesos and everywhere else in dollars", () => {
    expect(defaultCurrency("es")).toBe("ARS");
    for (const locale of ["en", "pt", "it", "fr"]) {
      expect(defaultCurrency(locale)).toBe("USD");
    }
  });

  it("holds the prices the launch was announced with", () => {
    expect(PRICES.ARS.regular).toBe(6000);
    expect(PRICES.ARS.launch).toBe(3000);
    expect(PRICES.USD.regular).toBe(5);
    expect(PRICES.USD.launch).toBe(2.5);
  });

  it("formats whole and fractional amounts without inventing decimals", () => {
    // Spanish writes four-digit numbers without a thousands separator ("3000",
    // but "10.000"), so this is the locale being right, not a missing dot.
    expect(formatPrice(3000, "ARS", "es")).toBe("$3000");
    expect(formatPrice(2.5, "USD", "en")).toBe("US$2.50");
    expect(formatPrice(5, "USD", "en")).toBe("US$5");
  });

  it("keeps the thousands separator where the locale uses one", () => {
    expect(formatPrice(10000, "ARS", "es")).toBe("$10.000");
  });
});
