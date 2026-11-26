import { sql, databaseConfigured } from "~/lib/db";
import { grantSubscription } from "../entitlement";
import type { PaymentProvider, SyncOutcome } from "./common";
import {
  fetchMercadoPagoOutcome,
  parseMercadoPagoNotification,
  verifyMercadoPagoSignature,
} from "./mercadopago";
import {
  fetchLemonSqueezyOutcome,
  parseLemonSqueezyEvent,
  verifyLemonSqueezySignature,
} from "./lemonsqueezy";

// The only path by which anyone becomes Plus. Order matters:
//   verify signature → skip if already recorded → read state from the provider
//   → find the account → write `subscriptions` → record the event.
// The event is recorded last so that a failure anywhere before it answers 5xx
// and the provider retries; recording first would turn that retry into a
// "duplicate" and lose the payment.

const MAX_BODY_BYTES = 256 * 1024;

interface VerifiedEvent {
  eventId: string;
  eventType: string;
  payload: unknown;
  load: () => Promise<SyncOutcome>;
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The body as text, or undefined once it passes `maxBytes`. Reading stops at
 * the cap, so an oversize POST is never buffered whole; a declared
 * Content-Length over the cap is refused before reading anything.
 */
async function readBodyCapped(request: Request, maxBytes: number): Promise<string | undefined> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return undefined;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function prepareMercadoPago(request: Request, raw: string, now: Date): VerifiedEvent | Response {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!secret || !token) return json(503, { error: "Mercado Pago is not configured" });

  const body = parseJson(raw);
  const requestId = request.headers.get("x-request-id") ?? undefined;
  const notification = parseMercadoPagoNotification(new URL(request.url), body, requestId);
  if (!notification) return json(400, { error: "Not a Mercado Pago notification" });

  const signed = verifyMercadoPagoSignature({
    signatureHeader: request.headers.get("x-signature"),
    requestId,
    dataId: notification.dataId,
    secret,
  });
  if (!signed) return json(401, { error: "Invalid signature" });

  return {
    eventId: notification.eventId,
    eventType: notification.type,
    payload: body ?? { query: Object.fromEntries(new URL(request.url).searchParams) },
    load: () => fetchMercadoPagoOutcome(notification, token, now),
  };
}

function prepareLemonSqueezy(request: Request, raw: string, now: Date): VerifiedEvent | Response {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  const apiKey = process.env.LEMONSQUEEZY_API_KEY;
  // Required, not optional: without it any subscription in the store is Plus.
  const variantId = process.env.LEMONSQUEEZY_VARIANT_ID;
  if (!secret || !apiKey || !variantId) return json(503, { error: "Lemon Squeezy is not configured" });

  // Verified over the raw bytes, before anything is parsed.
  if (!verifyLemonSqueezySignature(raw, request.headers.get("x-signature"), secret)) {
    return json(401, { error: "Invalid signature" });
  }
  const body = parseJson(raw);
  const event = parseLemonSqueezyEvent(body);
  if (!event) return json(400, { error: "Not a Lemon Squeezy event" });

  return {
    eventId: event.eventId,
    eventType: event.eventName,
    payload: body,
    load: () => fetchLemonSqueezyOutcome(event, apiKey, variantId, now),
  };
}

/**
 * The account a payment belongs to: the id the checkout carried, else a payer
 * email that matches exactly one *verified* account. Ambiguity grants nothing.
 *
 * Unverified addresses are skipped because anyone can sign up under someone
 * else's email; matching on it would give the payer's Plus to that account.
 * While verification is off in Neon Auth, this means a payment without a user
 * id is always recorded as unmatched, for reconciliation by hand.
 */
async function resolveUserId(claimedUserId?: string, email?: string): Promise<string | undefined> {
  if (claimedUserId) {
    const rows = (await sql()`
      select id::text as id from neon_auth."user" where id::text = ${claimedUserId} limit 1
    `) as unknown as { id: string }[];
    if (rows[0]) return rows[0].id;
  }
  if (email) {
    const rows = (await sql()`
      select id::text as id from neon_auth."user"
      where lower(email) = lower(${email}) and "emailVerified" = true
      limit 2
    `) as unknown as { id: string }[];
    if (rows.length === 1) return rows[0].id;
  }
  return undefined;
}

export async function handlePaymentWebhook(
  provider: PaymentProvider,
  request: Request,
  now: Date = new Date()
): Promise<Response> {
  if (!databaseConfigured()) return json(503, { error: "Database is not configured" });

  const raw = await readBodyCapped(request, MAX_BODY_BYTES);
  if (raw === undefined) return json(413, { error: "Payload too large" });

  const prepared =
    provider === "mercadopago"
      ? prepareMercadoPago(request, raw, now)
      : prepareLemonSqueezy(request, raw, now);
  if (prepared instanceof Response) return prepared;

  try {
    const seen = (await sql()`
      select 1 from payment_events
      where provider = ${provider} and event_id = ${prepared.eventId}
      limit 1
    `) as unknown as unknown[];
    if (seen.length > 0) return json(200, { ok: true, outcome: "duplicate" });

    const outcome = await prepared.load();
    let userId: string | undefined;

    if (outcome.kind === "sync") {
      userId = await resolveUserId(outcome.state.claimedUserId, outcome.state.email);
      if (userId) {
        await grantSubscription({
          userId,
          tier: "plus",
          status: outcome.state.status,
          provider,
          providerSubscriptionId: outcome.state.providerSubscriptionId,
          currency: outcome.state.currency,
          currentPeriodEnd: outcome.state.currentPeriodEnd,
        });
      } else {
        // Paid, but for nobody we can identify. Recorded with a null user so it
        // can be matched by hand; answering 200 stops pointless retries.
        console.error(
          `[billing] ${provider} subscription ${outcome.state.providerSubscriptionId} matches no account`
        );
      }
    } else if (outcome.kind === "reject") {
      console.error(`[billing] ${provider} event ${prepared.eventId} rejected: ${outcome.reason}`);
    }

    await sql()`
      insert into payment_events (provider, event_id, event_type, user_id, payload)
      values (${provider}, ${prepared.eventId}, ${prepared.eventType}, ${userId ?? null},
              ${JSON.stringify(prepared.payload)}::jsonb)
      on conflict (provider, event_id) do nothing
    `;

    return json(200, {
      ok: true,
      outcome: outcome.kind === "sync" ? (userId ? outcome.state.status : "unmatched") : outcome.kind,
    });
  } catch (err) {
    console.error(`[billing] ${provider} webhook failed, provider will retry:`, err);
    return json(500, { error: "Webhook processing failed" });
  }
}
