// Provider payloads in their real shape, shared by the webhook tests.

/** Shape of GET /preapproval/:id for a monthly subscription. */
export function preapproval(overrides: Record<string, unknown> = {}) {
  return {
    id: "2c938084726fca480172750000000000",
    payer_id: 123456789,
    payer_email: "learner@example.com",
    back_url: "https://learnphilosophy.app/",
    collector_id: 987654321,
    application_id: 1234567812345678,
    status: "authorized",
    reason: "LearnPhilosophy Plus",
    external_reference: "user-uuid-1",
    date_created: "2026-09-25T11:58:00.000-03:00",
    last_modified: "2026-09-25T11:59:00.000-03:00",
    init_point: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=2c93",
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 3000,
      currency_id: "ARS",
      start_date: "2026-09-25T11:59:00.000-03:00",
    },
    next_payment_date: "2026-10-25T11:59:00.000-03:00",
    payment_method_id: "account_money",
    ...overrides,
  };
}

/** Attributes of a subscription as the API and webhooks return them. */
export function lemonAttributes(overrides: Record<string, unknown> = {}) {
  return {
    store_id: 12345,
    customer_id: 67890,
    order_id: 11111,
    order_item_id: 22222,
    product_id: 33333,
    variant_id: 44444,
    product_name: "LearnPhilosophy Plus",
    variant_name: "Monthly",
    user_name: "Ada Learner",
    user_email: "ada@example.com",
    status: "active",
    status_formatted: "Active",
    card_brand: "visa",
    card_last_four: "4242",
    pause: null,
    cancelled: false,
    trial_ends_at: null,
    billing_anchor: 25,
    renews_at: "2026-10-25T12:00:00.000000Z",
    ends_at: null,
    created_at: "2026-09-25T11:58:00.000000Z",
    updated_at: "2026-09-25T11:59:00.000000Z",
    test_mode: false,
    ...overrides,
  };
}

export function subscriptionResponse(overrides: Record<string, unknown> = {}) {
  return {
    jsonapi: { version: "1.0" },
    links: { self: "https://api.lemonsqueezy.com/v1/subscriptions/1" },
    data: { type: "subscriptions", id: "1", attributes: lemonAttributes(overrides) },
  };
}

export function webhookBody(eventName = "subscription_created", userId: string | undefined = "user-uuid-2") {
  return {
    meta: {
      test_mode: false,
      event_name: eventName,
      webhook_id: "c2b8b7e2-0000-0000-0000-000000000000",
      ...(userId ? { custom_data: { user_id: userId } } : {}),
    },
    data: { type: "subscriptions", id: "1", attributes: lemonAttributes() },
  };
}
