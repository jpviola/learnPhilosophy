import type { APIEvent } from "@solidjs/start/server";
import { handlePaymentWebhook } from "~/lib/billing/webhooks/handler";

// Lemon Squeezy → Settings → Webhooks, with the subscription_* events.
export const POST = (event: APIEvent) => handlePaymentWebhook("lemonsqueezy", event.request);
