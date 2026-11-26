import type { APIEvent } from "@solidjs/start/server";
import { handleAuthProxyRequest } from "@neondatabase/neon-js/auth/server";

// Same-origin proxy to Neon's Managed Better Auth.
//
// Without it the browser talks to `*.neonauth.*.neon.tech` directly and the
// session cookie lands on *that* host — so it never reaches /api/me or /api/ask,
// and every signed-in learner (paying ones included) is served as anonymous.
// Routed through here, upstream's `__Secure-neon-auth.*` cookies are re-issued
// on this app's origin, where `billing/entitlement` can read them.

function config(): { baseUrl: string; cookieSecret: string } | undefined {
  // `||`, not `??`: a deploy that sets NEON_AUTH_BASE_URL to "" means "unset".
  const baseUrl = process.env.NEON_AUTH_BASE_URL || process.env.VITE_NEON_AUTH_URL;
  const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !cookieSecret || cookieSecret.length < 32) return undefined;
  return { baseUrl: baseUrl.replace(/\/$/, ""), cookieSecret };
}

async function handle(event: APIEvent): Promise<Response> {
  const cfg = config();
  if (!cfg) {
    console.error(
      "[auth] NEON_AUTH_BASE_URL (or VITE_NEON_AUTH_URL) and a NEON_AUTH_COOKIE_SECRET of 32+ chars are required."
    );
    // `message` is what the Better Auth client surfaces as the error, so the
    // sign-in form shows this instead of failing with no visible cause.
    const message = "Accounts are not configured on this server.";
    return new Response(JSON.stringify({ error: message, message }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }
  return handleAuthProxyRequest({
    request: event.request,
    path: event.params.path ?? "",
    baseUrl: cfg.baseUrl,
    cookieSecret: cfg.cookieSecret,
  });
}

export const GET = handle;
export const POST = handle;
