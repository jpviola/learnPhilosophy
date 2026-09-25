import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  parseLemonSqueezyEvent,
  subscriptionToOutcome,
  verifyLemonSqueezySignature,
} from "./lemonsqueezy";
import { subscriptionResponse, webhookBody } from "./fixtures";

const SECRET = "ls-signing-secret";
const NOW = new Date("2026-09-25T12:00:00Z");

describe("verifyLemonSqueezySignature", () => {
  const raw = JSON.stringify(webhookBody());
  const good = createHmac("sha256", SECRET).update(raw).digest("hex");

  it("accepts the HMAC of the raw body", () => {
    expect(verifyLemonSqueezySignature(raw, good, SECRET)).toBe(true);
  });

  // Re-serialising parsed JSON changes the bytes; it must be the raw body.
  it("rejects a body that was altered after signing", () => {
    expect(verifyLemonSqueezySignature(raw.replace("user-uuid-2", "user-uuid-X"), good, SECRET)).toBe(false);
  });

  it.each([null, "", "deadbeef", good.slice(0, 63) + "0"])("rejects signature %j", (sig) => {
    expect(verifyLemonSqueezySignature(raw, sig, SECRET)).toBe(false);
  });
});

describe("parseLemonSqueezyEvent", () => {
  it("reads the subscription and the account the checkout carried", () => {
    expect(parseLemonSqueezyEvent(webhookBody())).toEqual({
      eventName: "subscription_created",
      eventId: "subscription_created:subscriptions:1:2026-09-25T11:59:00.000000Z",
      subscriptionId: "1",
      claimedUserId: "user-uuid-2",
    });
  });

  it("finds the subscription behind an invoice event", () => {
    const body = {
      meta: { event_name: "subscription_payment_success" },
      data: {
        type: "subscription-invoices",
        id: "900",
        attributes: { subscription_id: 1, status: "paid", updated_at: "2026-10-25T12:00:01Z" },
      },
    };
    expect(parseLemonSqueezyEvent(body)?.subscriptionId).toBe("1");
  });

  it("names no subscription for unrelated events", () => {
    const body = { meta: { event_name: "order_created" }, data: { type: "orders", id: "5", attributes: {} } };
    expect(parseLemonSqueezyEvent(body)?.subscriptionId).toBeUndefined();
  });

  it.each([null, "x", {}, { meta: {} }, { data: {} }])("returns nothing for %j", (body) => {
    expect(parseLemonSqueezyEvent(body)).toBeUndefined();
  });
});

describe("subscriptionToOutcome", () => {
  it("activates through the renewal date plus grace", () => {
    expect(subscriptionToOutcome(subscriptionResponse(), undefined, NOW)).toEqual({
      kind: "sync",
      state: {
        providerSubscriptionId: "1",
        status: "active",
        currentPeriodEnd: new Date("2026-10-28T12:00:00.000Z"),
        currency: "USD",
        email: "ada@example.com",
      },
    });
  });

  it("keeps a cancelled plan until ends_at", () => {
    const outcome = subscriptionToOutcome(
      subscriptionResponse({ status: "cancelled", cancelled: true, ends_at: "2026-10-25T12:00:00Z" }),
      undefined,
      NOW
    );
    expect(outcome).toMatchObject({
      kind: "sync",
      state: { status: "canceled", currentPeriodEnd: new Date("2026-10-25T12:00:00Z") },
    });
  });

  it.each([
    ["expired", "inactive"],
    ["past_due", "past_due"],
    ["unpaid", "past_due"],
    ["paused", "canceled"],
    ["on_trial", "active"],
  ])("maps %s to %s", (status, expected) => {
    expect(subscriptionToOutcome(subscriptionResponse({ status }), undefined, NOW)).toMatchObject({
      kind: "sync",
      state: { status: expected },
    });
  });

  it("refuses a subscription to another product when the variant is pinned", () => {
    expect(subscriptionToOutcome(subscriptionResponse({ variant_id: 1 }), "44444", NOW).kind).toBe(
      "reject"
    );
    expect(subscriptionToOutcome(subscriptionResponse(), "44444", NOW).kind).toBe("sync");
  });

  it("rejects a malformed response", () => {
    expect(subscriptionToOutcome({ data: null }, undefined, NOW).kind).toBe("reject");
  });
});
