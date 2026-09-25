import {
  RENEWAL_GRACE_DAYS,
  addDays,
  fetchJson,
  hmacSha256HexMatches,
  isRecord,
  parseDate,
  str,
  type SyncOutcome,
} from "./common";

// Lemon Squeezy subscriptions. Webhook payloads are snapshots and can arrive
// out of order, so — as with Mercado Pago — the subscription is read back from
// the API and the payload only says which one changed and whose it is.

const API = "https://api.lemonsqueezy.com/v1";

export interface LemonSqueezyEvent {
  eventName: string;
  eventId: string;
  subscriptionId?: string;
  /** `checkout[custom][user_id]`, echoed back only in the webhook's meta. */
  claimedUserId?: string;
}

/** `X-Signature`: a hex HMAC-SHA256 of the raw request body. */
export function verifyLemonSqueezySignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  return hmacSha256HexMatches(secret, rawBody, signatureHeader ?? "");
}

export function parseLemonSqueezyEvent(body: unknown): LemonSqueezyEvent | undefined {
  if (!isRecord(body)) return undefined;
  const meta = isRecord(body.meta) ? body.meta : undefined;
  const data = isRecord(body.data) ? body.data : undefined;
  const eventName = meta && str(meta.event_name);
  if (!meta || !data || !eventName) return undefined;

  const attributes = isRecord(data.attributes) ? data.attributes : {};
  const custom = isRecord(meta.custom_data) ? meta.custom_data : {};
  const subscriptionId =
    data.type === "subscriptions"
      ? str(data.id)
      : data.type === "subscription-invoices"
        ? str(attributes.subscription_id)
        : undefined;

  // Lemon Squeezy sends no event id; the resource's own version stands in.
  const eventId = [eventName, str(data.type), str(data.id), str(attributes.updated_at)]
    .map((part) => part ?? "")
    .join(":");
  return { eventName, eventId, subscriptionId, claimedUserId: str(custom.user_id) };
}

/** Maps GET /subscriptions/:id onto a subscription state. */
export function subscriptionToOutcome(
  response: unknown,
  expectedVariantId: string | undefined,
  now: Date = new Date()
): SyncOutcome {
  const data = isRecord(response) && isRecord(response.data) ? response.data : undefined;
  const attributes = data && isRecord(data.attributes) ? data.attributes : undefined;
  const id = data && str(data.id);
  const status = attributes && str(attributes.status);
  if (!id || !attributes || !status) {
    return { kind: "reject", reason: "subscription without id or status" };
  }
  if (expectedVariantId && str(attributes.variant_id) !== expectedVariantId) {
    return { kind: "reject", reason: `variant ${str(attributes.variant_id)} is not the Plus plan` };
  }

  const base = {
    providerSubscriptionId: id,
    currency: "USD" as const,
    email: str(attributes.user_email),
  };

  switch (status) {
    case "active":
    case "on_trial": {
      const renews = parseDate(attributes.renews_at) ?? addDays(now, 31);
      return {
        kind: "sync",
        state: { ...base, status: "active", currentPeriodEnd: addDays(renews, RENEWAL_GRACE_DAYS) },
      };
    }
    // Cancelled keeps access until `ends_at`, the end of the period paid for.
    case "cancelled":
      return {
        kind: "sync",
        state: { ...base, status: "canceled", currentPeriodEnd: parseDate(attributes.ends_at) ?? null },
      };
    case "paused":
      return { kind: "sync", state: { ...base, status: "canceled", currentPeriodEnd: null } };
    case "past_due":
    case "unpaid":
      return { kind: "sync", state: { ...base, status: "past_due", currentPeriodEnd: null } };
    case "expired":
      return { kind: "sync", state: { ...base, status: "inactive", currentPeriodEnd: null } };
    default:
      return { kind: "ignore", reason: `unhandled subscription status "${status}"` };
  }
}

export async function fetchLemonSqueezyOutcome(
  event: LemonSqueezyEvent,
  apiKey: string,
  expectedVariantId: string | undefined,
  now: Date = new Date()
): Promise<SyncOutcome> {
  if (!event.subscriptionId) return { kind: "ignore", reason: `event "${event.eventName}"` };
  const response = await fetchJson(
    `${API}/subscriptions/${encodeURIComponent(event.subscriptionId)}`,
    { Accept: "application/vnd.api+json", Authorization: `Bearer ${apiKey}` }
  );
  const outcome = subscriptionToOutcome(response, expectedVariantId, now);
  if (outcome.kind !== "sync") return outcome;
  return { kind: "sync", state: { ...outcome.state, claimedUserId: event.claimedUserId } };
}
