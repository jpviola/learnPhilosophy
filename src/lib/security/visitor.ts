// Identity for visitors who haven't signed in.
//
// `clientKey` falls back to the literal "anonymous" when no proxy header is
// present, which is fine for rate limiting (it is per-process and short-lived)
// but wrong for a daily quota: it collapses every anonymous visitor into one
// bucket, so a single deployment would run out of free questions for everybody.
//
// The IP comes first because the visitor can't choose it per request. The
// cookie is client-controlled — preferring it would let a caller send a fresh
// random `lp_visitor` with every request and get a fresh allowance each time —
// so it is only the key when there is no IP to go on (local dev, no proxy).

const VISITOR_COOKIE = "lp_visitor";
const VISITOR_RE = /(?:^|;\s*)lp_visitor=([A-Za-z0-9_-]{8,64})(?:;|$)/;

export interface VisitorKey {
  key: string;
  /** Set on the response when the visitor didn't have a cookie yet. */
  setCookie?: string;
}

/**
 * A key for anonymous quota. Prefers a proxy-provided IP, then an existing
 * cookie, and only mints a new id when it has neither.
 */
export function visitorKey(request: Request, ipKey: string): VisitorKey {
  if (ipKey && ipKey !== "anonymous") return { key: `ip:${ipKey}` };

  const existing = request.headers.get("cookie")?.match(VISITOR_RE)?.[1];
  if (existing) return { key: `visitor:${existing}` };

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  return {
    key: `visitor:${id}`,
    setCookie: `${VISITOR_COOKIE}=${id}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`,
  };
}
