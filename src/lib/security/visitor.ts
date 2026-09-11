// Identity for visitors who haven't signed in.
//
// `clientKey` falls back to the literal "anonymous" when no proxy header is
// present, which is fine for rate limiting (it is per-process and short-lived)
// but wrong for a daily quota: it collapses every anonymous visitor into one
// bucket, so a single deployment would run out of free questions for everybody.
//
// A cookie gives each browser its own bucket. Clearing it resets the count —
// but so does changing IP, and this is a free tier, not a paywall.

const VISITOR_COOKIE = "lp_visitor";
const VISITOR_RE = /(?:^|;\s*)lp_visitor=([A-Za-z0-9_-]{8,64})(?:;|$)/;

export interface VisitorKey {
  key: string;
  /** Set on the response when the visitor didn't have a cookie yet. */
  setCookie?: string;
}

/**
 * A per-browser key for anonymous quota. Prefers an existing cookie, then a
 * proxy-provided IP, and only mints a new id when it has neither.
 */
export function visitorKey(request: Request, ipKey: string): VisitorKey {
  const existing = request.headers.get("cookie")?.match(VISITOR_RE)?.[1];
  if (existing) return { key: `visitor:${existing}` };

  // A real IP is a better key than a fresh cookie: it survives a cleared
  // browser, and behind a proxy it is what we have.
  if (ipKey && ipKey !== "anonymous") return { key: `ip:${ipKey}` };

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  return {
    key: `visitor:${id}`,
    setCookie: `${VISITOR_COOKIE}=${id}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`,
  };
}
