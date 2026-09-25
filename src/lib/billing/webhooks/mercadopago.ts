import { PRICES } from "../tiers";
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

// Mercado Pago subscriptions (preapprovals). A notification only names a
// resource; its state is always read back from the API, so a replayed or
// out-of-order notification can at worst re-apply the current truth.

const API = "https://api.mercadopago.com";

export interface MercadoPagoNotification {
  type: string;
  /** The `data.id` the signature was computed over. */
  dataId: string;
  eventId: string;
}

export function parseMercadoPagoNotification(
  url: URL,
  body: unknown,
  requestId: string | undefined
): MercadoPagoNotification | undefined {
  const b = isRecord(body) ? body : {};
  const data = isRecord(b.data) ? b.data : {};
  // The signature covers the query-string `data.id`, so it takes precedence.
  const type = str(url.searchParams.get("type")) ?? str(b.type);
  const dataId = str(url.searchParams.get("data.id")) ?? str(data.id);
  if (!type || !dataId) return undefined;
  const eventId = str(b.id) ?? `${type}:${dataId}:${requestId ?? str(b.date_created) ?? ""}`;
  return { type, dataId, eventId };
}

/**
 * Checks the `x-signature` header (`ts=…,v1=…`): an HMAC-SHA256 of
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`, where parts whose value is
 * absent are left out and an alphanumeric id is lowercased.
 */
export function verifyMercadoPagoSignature(input: {
  signatureHeader: string | null;
  requestId: string | undefined;
  dataId: string;
  secret: string;
}): boolean {
  if (!input.signatureHeader) return false;
  const parts = new Map<string, string>();
  for (const part of input.signatureHeader.split(",")) {
    const eq = part.indexOf("=");
    if (eq > 0) parts.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (!ts || !v1) return false;

  const id = /^[a-z0-9]+$/i.test(input.dataId) ? input.dataId.toLowerCase() : input.dataId;
  let manifest = `id:${id};`;
  if (input.requestId) manifest += `request-id:${input.requestId};`;
  manifest += `ts:${ts};`;
  return hmacSha256HexMatches(input.secret, manifest, v1);
}

/** Maps a preapproval (GET /preapproval/:id) onto a subscription state. */
export function preapprovalToOutcome(preapproval: unknown, now: Date = new Date()): SyncOutcome {
  if (!isRecord(preapproval)) return { kind: "reject", reason: "preapproval is not an object" };
  const id = str(preapproval.id);
  const status = str(preapproval.status);
  if (!id || !status) return { kind: "reject", reason: "preapproval without id or status" };

  // Anyone holding the checkout link can't change its price, but a preapproval
  // created some other way on this account could be for anything. Only a
  // monthly peso subscription at no less than the launch price buys Plus.
  const recurring = isRecord(preapproval.auto_recurring) ? preapproval.auto_recurring : {};
  const amount = Number(recurring.transaction_amount);
  const currency = str(recurring.currency_id);
  const frequency = Number(recurring.frequency);
  const frequencyType = str(recurring.frequency_type);
  if (
    currency !== "ARS" ||
    !(amount >= PRICES.ARS.launch) ||
    frequency !== 1 ||
    frequencyType !== "months"
  ) {
    return {
      kind: "reject",
      reason: `not the Plus plan: ${amount} ${currency} every ${frequency} ${frequencyType}`,
    };
  }

  const base = {
    providerSubscriptionId: id,
    currency: "ARS" as const,
    claimedUserId: str(preapproval.external_reference),
    email: str(preapproval.payer_email),
  };

  switch (status) {
    case "authorized": {
      const next = parseDate(preapproval.next_payment_date) ?? addDays(now, 31);
      return {
        kind: "sync",
        state: { ...base, status: "active", currentPeriodEnd: addDays(next, RENEWAL_GRACE_DAYS) },
      };
    }
    // Paused charges nothing further; like a cancellation, it keeps what was
    // already paid for and no more.
    case "paused":
    case "cancelled":
      return { kind: "sync", state: { ...base, status: "canceled", currentPeriodEnd: null } };
    case "pending":
      return { kind: "ignore", reason: "checkout not completed" };
    default:
      return { kind: "ignore", reason: `unhandled preapproval status "${status}"` };
  }
}

export async function fetchMercadoPagoOutcome(
  notification: MercadoPagoNotification,
  accessToken: string,
  now: Date = new Date()
): Promise<SyncOutcome> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  let preapprovalId: string;

  if (notification.type === "subscription_preapproval") {
    preapprovalId = notification.dataId;
  } else if (notification.type === "subscription_authorized_payment") {
    // A monthly charge. Its preapproval carries the new next_payment_date.
    const charge = await fetchJson(
      `${API}/authorized_payments/${encodeURIComponent(notification.dataId)}`,
      headers
    );
    const id = isRecord(charge) ? str(charge.preapproval_id) : undefined;
    if (!id) return { kind: "reject", reason: "authorized payment without a preapproval" };
    preapprovalId = id;
  } else {
    return { kind: "ignore", reason: `event type "${notification.type}"` };
  }

  const preapproval = await fetchJson(
    `${API}/preapproval/${encodeURIComponent(preapprovalId)}`,
    headers
  );
  return preapprovalToOutcome(preapproval, now);
}
