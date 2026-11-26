// Identity for visitors who haven't signed in.
//
// The `lp_visitor` cookie is the visitor, so learners sharing one address (a
// campus NAT, a mobile carrier's CGNAT) each get their own free allowance. The
// cookie is client-controlled — a script can send a fresh one per request — so
// the IP is returned as a ceiling key, capping everything that comes from one
// address (see ANON_IP_CEILING_MULTIPLIER in billing/quota).
//
// The IP comes from `clientKey`, which only trusts forwarding headers when
// TRUSTED_PROXY_HOPS says a proxy wrote them.

const VISITOR_COOKIE = "lp_visitor";
const VISITOR_RE = /(?:^|;\s*)lp_visitor=([A-Za-z0-9_-]{8,64})(?:;|$)/;

export interface VisitorKey {
  key: string;
  /** The visitor's IP, capping all cookies from that address. Absent when unknown. */
  ceilingKey?: string;
  /** Set on the response when the visitor didn't have a cookie yet. */
  setCookie?: string;
}

/** A key for anonymous quota: the visitor cookie (minted if missing), capped by IP. */
export function visitorKey(request: Request, ipKey: string): VisitorKey {
  const ceilingKey = ipKey && ipKey !== "anonymous" ? `ip:${ipKey}` : undefined;

  const existing = request.headers.get("cookie")?.match(VISITOR_RE)?.[1];
  if (existing) return { key: `visitor:${existing}`, ceilingKey };

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  return {
    key: `visitor:${id}`,
    ceilingKey,
    setCookie: `${VISITOR_COOKIE}=${id}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`,
  };
}
