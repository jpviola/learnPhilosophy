import type { APIEvent } from "@solidjs/start/server";
import { handlePaymentWebhook } from "~/lib/billing/webhooks/handler";

// Mercado Pago → Tus integraciones → Webhooks, event "Planes y suscripciones".
export const POST = (event: APIEvent) => handlePaymentWebhook("mercadopago", event.request);
