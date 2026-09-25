import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  parseMercadoPagoNotification,
  preapprovalToOutcome,
  verifyMercadoPagoSignature,
} from "./mercadopago";
import { preapproval } from "./fixtures";

const SECRET = "mp-webhook-secret";
const NOW = new Date("2026-09-25T12:00:00Z");

function sign(manifest: string, secret = SECRET): string {
  return createHmac("sha256", secret).update(manifest).digest("hex");
}

describe("verifyMercadoPagoSignature", () => {
  const base = { requestId: "bb56a2f1-6aae-46ac-982e-9dcd3581d08e", dataId: "123456" };
  const manifest = `id:123456;request-id:${base.requestId};ts:1704908010;`;

  it("accepts a correctly signed notification", () => {
    const header = `ts=1704908010,v1=${sign(manifest)}`;
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: header, secret: SECRET })).toBe(true);
  });

  it("tolerates whitespace around the header parts", () => {
    const header = `ts=1704908010, v1=${sign(manifest)}`;
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: header, secret: SECRET })).toBe(true);
  });

  // Mercado Pago signs alphanumeric ids in lowercase, whatever the URL says.
  it("lowercases an alphanumeric data.id", () => {
    const m = `id:2c938084abc;request-id:${base.requestId};ts:1;`;
    const header = `ts=1,v1=${sign(m)}`;
    expect(
      verifyMercadoPagoSignature({ ...base, dataId: "2C938084ABC", signatureHeader: header, secret: SECRET })
    ).toBe(true);
  });

  it("leaves request-id out of the manifest when the header is absent", () => {
    const header = `ts=1,v1=${sign("id:123456;ts:1;")}`;
    expect(
      verifyMercadoPagoSignature({ ...base, requestId: undefined, signatureHeader: header, secret: SECRET })
    ).toBe(true);
  });

  it.each([
    ["a missing header", null],
    ["a header without v1", "ts=1704908010"],
    ["a non-hex signature", "ts=1704908010,v1=not-a-signature"],
    ["a signature by another secret", `ts=1704908010,v1=${sign(manifest, "other")}`],
    ["a replayed signature with a changed ts", `ts=1704908011,v1=${sign(manifest)}`],
  ])("rejects %s", (_label, header) => {
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: header, secret: SECRET })).toBe(false);
  });

  // The attack the signature exists for: a valid signature moved onto another
  // resource id, to make us fetch (and grant from) a subscription of choice.
  it("rejects a signature moved onto another data.id", () => {
    const header = `ts=1704908010,v1=${sign(manifest)}`;
    expect(
      verifyMercadoPagoSignature({ ...base, dataId: "999999", signatureHeader: header, secret: SECRET })
    ).toBe(false);
  });
});

describe("parseMercadoPagoNotification", () => {
  const body = {
    action: "updated",
    api_version: "v1",
    data: { id: "2c938084726fca480172750000000000" },
    date_created: "2026-09-25T14:59:00Z",
    id: 12345678901,
    live_mode: true,
    type: "subscription_preapproval",
    user_id: 987654321,
  };

  it("reads type, data.id and the notification id", () => {
    const url = new URL("https://x/api/webhooks/mercadopago");
    expect(parseMercadoPagoNotification(url, body, "req-1")).toEqual({
      type: "subscription_preapproval",
      dataId: "2c938084726fca480172750000000000",
      eventId: "12345678901",
    });
  });

  // The signature is computed over the query string's data.id.
  it("prefers the query string over the body", () => {
    const url = new URL("https://x/api/webhooks/mercadopago?data.id=abc&type=subscription_authorized_payment");
    const parsed = parseMercadoPagoNotification(url, body, "req-1");
    expect(parsed?.dataId).toBe("abc");
    expect(parsed?.type).toBe("subscription_authorized_payment");
  });

  it("returns nothing without a type or id", () => {
    expect(parseMercadoPagoNotification(new URL("https://x/"), {}, undefined)).toBeUndefined();
    expect(parseMercadoPagoNotification(new URL("https://x/"), "garbage", undefined)).toBeUndefined();
  });
});

describe("preapprovalToOutcome", () => {
  it("activates an authorized subscription through the next charge plus grace", () => {
    const outcome = preapprovalToOutcome(preapproval(), NOW);
    expect(outcome).toEqual({
      kind: "sync",
      state: {
        providerSubscriptionId: "2c938084726fca480172750000000000",
        status: "active",
        currentPeriodEnd: new Date("2026-10-28T14:59:00.000Z"),
        currency: "ARS",
        claimedUserId: "user-uuid-1",
        email: "learner@example.com",
      },
    });
  });

  // A failed renewal leaves next_payment_date in the past; access then lapses
  // on its own once the grace days are over.
  it("lets access lapse when the next charge is overdue", () => {
    const outcome = preapprovalToOutcome(
      preapproval({ next_payment_date: "2026-09-01T00:00:00.000Z" }),
      NOW
    );
    expect(outcome.kind === "sync" && outcome.state.currentPeriodEnd! < NOW).toBe(true);
  });

  it.each(["cancelled", "paused"])("maps %s to canceled without inventing an end date", (status) => {
    const outcome = preapprovalToOutcome(preapproval({ status }), NOW);
    expect(outcome).toMatchObject({ kind: "sync", state: { status: "canceled", currentPeriodEnd: null } });
  });

  it("ignores a checkout that was never completed", () => {
    expect(preapprovalToOutcome(preapproval({ status: "pending" }), NOW).kind).toBe("ignore");
  });

  it.each([
    ["a cheaper amount", { transaction_amount: 10 }],
    ["another currency", { currency_id: "BRL" }],
    ["a yearly frequency", { frequency: 12 }],
    ["a daily frequency", { frequency_type: "days" }],
    ["a missing amount", { transaction_amount: undefined }],
  ])("refuses to grant Plus for %s", (_label, recurring) => {
    const p = preapproval();
    const outcome = preapprovalToOutcome(
      { ...p, auto_recurring: { ...p.auto_recurring, ...recurring } },
      NOW
    );
    expect(outcome.kind).toBe("reject");
  });

  it("accepts the regular price once the launch discount ends", () => {
    const p = preapproval();
    const outcome = preapprovalToOutcome(
      { ...p, auto_recurring: { ...p.auto_recurring, transaction_amount: 6000 } },
      NOW
    );
    expect(outcome).toMatchObject({ kind: "sync", state: { status: "active" } });
  });
});
