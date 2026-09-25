import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "node:crypto";
import { handlePaymentWebhook } from "./handler";
import { preapproval, subscriptionResponse, webhookBody } from "./fixtures";

// The database and the providers' APIs are faked; what is under test is the
// order of operations — above all, that nothing is granted without a valid
// signature and that a failure is never recorded as handled.

const db = vi.hoisted(() => ({
  queries: [] as { text: string; values: unknown[] }[],
  seenEvent: false,
  usersById: new Set<string>(),
  usersByEmail: new Map<string, string[]>(),
}));

vi.mock("~/lib/db", () => ({
  databaseConfigured: () => true,
  sql: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ");
    db.queries.push({ text, values });
    if (text.includes("from payment_events")) return Promise.resolve(db.seenEvent ? [{ one: 1 }] : []);
    if (text.includes("where id::text =")) {
      const id = String(values[0]);
      return Promise.resolve(db.usersById.has(id) ? [{ id }] : []);
    }
    if (text.includes("lower(email)")) {
      const ids = db.usersByEmail.get(String(values[0]).toLowerCase()) ?? [];
      return Promise.resolve(ids.map((id) => ({ id })));
    }
    return Promise.resolve([]);
  },
}));

const NOW = new Date("2026-09-25T12:00:00Z");
const MP_SECRET = "mp-secret";
const LS_SECRET = "ls-secret";
const ENV = {
  MERCADOPAGO_WEBHOOK_SECRET: MP_SECRET,
  MERCADOPAGO_ACCESS_TOKEN: "APP_USR-token",
  LEMONSQUEEZY_WEBHOOK_SECRET: LS_SECRET,
  LEMONSQUEEZY_API_KEY: "ls-api-key",
};

let apiResponse: { status: number; body: unknown };
const fetchMock = vi.fn(async (_url: string) =>
  new Response(JSON.stringify(apiResponse.body), { status: apiResponse.status })
);

function mercadoPagoRequest(opts: { secret?: string; dataId?: string } = {}): Request {
  const dataId = opts.dataId ?? "2c938084726fca480172750000000000";
  const requestId = "req-123";
  const ts = "1727265600";
  const v1 = createHmac("sha256", opts.secret ?? MP_SECRET)
    .update(`id:${dataId};request-id:${requestId};ts:${ts};`)
    .digest("hex");
  return new Request(
    `https://app.test/api/webhooks/mercadopago?data.id=${dataId}&type=subscription_preapproval`,
    {
      method: "POST",
      headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId },
      body: JSON.stringify({
        action: "updated",
        data: { id: dataId },
        id: 555001,
        type: "subscription_preapproval",
      }),
    }
  );
}

function lemonSqueezyRequest(body: unknown, secret = LS_SECRET): Request {
  const raw = JSON.stringify(body);
  return new Request("https://app.test/api/webhooks/lemonsqueezy", {
    method: "POST",
    headers: { "x-signature": createHmac("sha256", secret).update(raw).digest("hex") },
    body: raw,
  });
}

const subscriptionWrites = () => db.queries.filter((q) => q.text.includes("insert into subscriptions"));
const eventWrites = () => db.queries.filter((q) => q.text.includes("insert into payment_events"));

beforeEach(() => {
  db.queries = [];
  db.seenEvent = false;
  db.usersById = new Set(["user-uuid-1", "user-uuid-2"]);
  db.usersByEmail = new Map();
  apiResponse = { status: 200, body: preapproval() };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("handlePaymentWebhook — Mercado Pago", () => {
  it("activates Plus for the account the checkout carried", async () => {
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, outcome: "active" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.mercadopago.com/preapproval/2c938084726fca480172750000000000",
      expect.objectContaining({ headers: { Authorization: "Bearer APP_USR-token" } })
    );
    const [grant] = subscriptionWrites();
    expect(grant.values.slice(0, 6)).toEqual([
      "user-uuid-1",
      "plus",
      "active",
      "mercadopago",
      "2c938084726fca480172750000000000",
      "ARS",
    ]);
    expect(eventWrites()[0].values.slice(0, 4)).toEqual([
      "mercadopago",
      "555001",
      "subscription_preapproval",
      "user-uuid-1",
    ]);
  });

  it("records the event only after the subscription is written", async () => {
    await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    const order = db.queries.map((q) => q.text);
    expect(order.findIndex((t) => t.includes("insert into subscriptions"))).toBeLessThan(
      order.findIndex((t) => t.includes("insert into payment_events"))
    );
  });

  it("refuses a forged signature without touching the database or the API", async () => {
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest({ secret: "wrong" }), NOW);
    expect(res.status).toBe(401);
    expect(db.queries).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips an event it has already handled", async () => {
    db.seenEvent = true;
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(await res.json()).toEqual({ ok: true, outcome: "duplicate" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(subscriptionWrites()).toHaveLength(0);
  });

  // If the event were recorded before the failure, the provider's retry would
  // be skipped as a duplicate and the payment would never activate anything.
  it("answers 500 and records nothing when the provider API fails", async () => {
    apiResponse = { status: 502, body: { message: "bad gateway" } };
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(res.status).toBe(500);
    expect(eventWrites()).toHaveLength(0);
    expect(subscriptionWrites()).toHaveLength(0);
  });

  it("falls back to the payer's email when the reference matches no account", async () => {
    apiResponse = { status: 200, body: preapproval({ external_reference: null }) };
    db.usersByEmail.set("learner@example.com", ["user-uuid-9"]);
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(await res.json()).toEqual({ ok: true, outcome: "active" });
    expect(subscriptionWrites()[0].values[0]).toBe("user-uuid-9");
  });

  it("grants nothing when the email matches more than one account", async () => {
    apiResponse = { status: 200, body: preapproval({ external_reference: "no-such-user" }) };
    db.usersByEmail.set("learner@example.com", ["user-a", "user-b"]);
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(await res.json()).toEqual({ ok: true, outcome: "unmatched" });
    expect(subscriptionWrites()).toHaveLength(0);
    // Kept, with no user, so it can be matched by hand.
    expect(eventWrites()[0].values[3]).toBeNull();
  });

  it("records but never grants a subscription that isn't the Plus plan", async () => {
    const p = preapproval();
    apiResponse = {
      status: 200,
      body: { ...p, auto_recurring: { ...p.auto_recurring, transaction_amount: 1 } },
    };
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(await res.json()).toEqual({ ok: true, outcome: "reject" });
    expect(subscriptionWrites()).toHaveLength(0);
    expect(eventWrites()).toHaveLength(1);
  });

  it("answers 503 when Mercado Pago isn't configured", async () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", "");
    const res = await handlePaymentWebhook("mercadopago", mercadoPagoRequest(), NOW);
    expect(res.status).toBe(503);
  });
});

describe("handlePaymentWebhook — Lemon Squeezy", () => {
  it("syncs a cancellation, keeping access until ends_at", async () => {
    apiResponse = {
      status: 200,
      body: subscriptionResponse({ status: "cancelled", ends_at: "2026-10-25T12:00:00Z" }),
    };
    const res = await handlePaymentWebhook(
      "lemonsqueezy",
      lemonSqueezyRequest(webhookBody("subscription_cancelled")),
      NOW
    );
    expect(await res.json()).toEqual({ ok: true, outcome: "canceled" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.lemonsqueezy.com/v1/subscriptions/1",
      expect.anything()
    );
    const [grant] = subscriptionWrites();
    expect(grant.values.slice(0, 6)).toEqual(["user-uuid-2", "plus", "canceled", "lemonsqueezy", "1", "USD"]);
    expect(grant.values[6]).toBe("2026-10-25T12:00:00.000Z");
  });

  it("refuses a body signed with another secret", async () => {
    const res = await handlePaymentWebhook(
      "lemonsqueezy",
      lemonSqueezyRequest(webhookBody(), "not-the-secret"),
      NOW
    );
    expect(res.status).toBe(401);
    expect(db.queries).toHaveLength(0);
  });

  it("ignores events that don't concern a subscription", async () => {
    const body = { meta: { event_name: "order_created" }, data: { type: "orders", id: "5", attributes: {} } };
    const res = await handlePaymentWebhook("lemonsqueezy", lemonSqueezyRequest(body), NOW);
    expect(await res.json()).toEqual({ ok: true, outcome: "ignore" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(subscriptionWrites()).toHaveLength(0);
  });
});
