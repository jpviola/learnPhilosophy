import { createHmac, timingSafeEqual } from "node:crypto";
import type { Currency } from "../tiers";

export type PaymentProvider = "mercadopago" | "lemonsqueezy";

/** What a provider says about one subscription, mapped onto `subscriptions`. */
export interface SubscriptionState {
  providerSubscriptionId: string;
  status: "active" | "canceled" | "past_due" | "inactive";
  /**
   * Paid-through date. Null on a non-active state means "unknown" — the stored
   * end is kept, so a cancellation never erases the month already paid for.
   */
  currentPeriodEnd: Date | null;
  currency: Currency;
  /** The account the checkout was opened for, as echoed back by the provider. */
  claimedUserId?: string;
  /** The payer's email: the fallback when no account id came back. */
  email?: string;
}

export type SyncOutcome =
  | { kind: "sync"; state: SubscriptionState }
  /** Nothing to change (a pending checkout, an event type we don't act on). */
  | { kind: "ignore"; reason: string }
  /** Authentic, but not a subscription to our plan — never grant from it. */
  | { kind: "reject"; reason: string };

/**
 * Days past the renewal date that access survives. Providers charge on the
 * renewal date and notify afterwards; without slack every renewal would drop
 * the learner to free for the minutes (or hours) in between.
 */
export const RENEWAL_GRACE_DAYS = 3;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Parses a provider timestamp; undefined for missing or unparseable values. */
export function parseDate(value: unknown): Date | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Constant-time check of a hex HMAC-SHA256 signature over `message`. */
export function hmacSha256HexMatches(secret: string, message: string, signatureHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(signatureHex)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signatureHex, "hex"));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** GET a provider resource as JSON, failing loudly so the webhook is retried. */
export async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}
