import type { APIEvent } from "@solidjs/start/server";
import { getMetaBySlug } from "~/lib/content";
import { getTopicBody } from "~/lib/content-body";
import { translateBody } from "~/lib/translate";
import { rateLimit, clientKey } from "~/lib/security/input-guard";
import { visitorKey } from "~/lib/security/visitor";
import { consumeQuotaFor, peekQuotaFor } from "~/lib/billing/quota";
import { resolveIdentity } from "~/lib/billing/entitlement";
import { resolveLocale, SUPPORTED_LOCALES } from "~/i18n/locale";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function POST(event: APIEvent) {
  const limit = rateLimit(clientKey(event.request, event.clientAddress));
  if (!limit.ok) return json({ error: "Too many requests" }, 429);

  let payload: { slug?: string; locale?: string; tier?: string };
  try {
    payload = await event.request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const meta = payload.slug ? getMetaBySlug(payload.slug) : undefined;
  const body = meta ? getTopicBody(meta.id) : undefined;
  if (!meta || !body) return json({ error: "Unknown topic" }, 404);

  const locale = resolveLocale(payload.locale);
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
    return json({ error: "Unsupported locale" }, 400);
  }

  // Already in the requested language — nothing to translate.
  if (meta.lang === locale) {
    return json({ body, translated: false, sameLanguage: true });
  }

  // A translation is a full-document model call, so it is metered per plan —
  // but only when it actually reaches the model. Serving the same topic from
  // the in-process cache costs nothing, and the free tier is small enough
  // (2/day) that charging for cache hits would cut people off for re-reading a
  // page they already opened.
  const identity = await resolveIdentity(event.request, visitorKey(event.request, clientKey(event.request, event.clientAddress)));
  const allowance = await peekQuotaFor(identity, identity.tier, "translations");
  if (!allowance.ok) {
    return json(
      { error: "translation quota reached", reason: "quota", tier: identity.tier, limit: allowance.limit },
      429
    );
  }

  const result = await translateBody(locale, body);
  if (result.billable) {
    await consumeQuotaFor(identity, identity.tier, "translations");
  }
  return json({ body: result.body, translated: result.translated });
}
