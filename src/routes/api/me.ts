import type { APIEvent } from "@solidjs/start/server";
import { resolveIdentity } from "~/lib/billing/entitlement";
import { peekQuotaFor } from "~/lib/billing/quota";
import { clientKey } from "~/lib/security/input-guard";
import { visitorKey } from "~/lib/security/visitor";
import { limitsFor } from "~/lib/billing/tiers";

// Who the browser is, according to the server. The UI reads its plan and its
// remaining questions from here rather than from localStorage: the tier is
// decided server-side now, so anything the client remembered about it would be
// a guess it has no business making.

export async function GET(event: APIEvent) {
  const visitor = visitorKey(event.request, clientKey(event.request, event.clientAddress));
  const identity = await resolveIdentity(event.request, visitor);
  const questions = await peekQuotaFor(identity, identity.tier, "questions");

  return new Response(
    JSON.stringify({
      signedIn: Boolean(identity.userId),
      // Their own id. The checkout carries it so the payment webhook knows
      // whose subscription to activate.
      userId: identity.userId ?? null,
      email: identity.email ?? null,
      tier: identity.tier,
      subscriptionActive: identity.subscriptionActive,
      questions: {
        used: questions.used,
        limit: questions.limit,
        remaining: questions.remaining,
      },
      translationsPerDay: limitsFor(identity.tier).translationsPerDay,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        // Per-visitor and changes as they use the app; never cache it.
        "Cache-Control": "no-store",
        ...(visitor.setCookie ? { "Set-Cookie": visitor.setCookie } : {}),
      },
    }
  );
}
