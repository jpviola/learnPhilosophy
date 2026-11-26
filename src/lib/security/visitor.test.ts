import { describe, it, expect } from "vitest";
import { visitorKey } from "./visitor";

const withCookie = (cookie: string) => new Request("https://x/", { headers: { cookie } });

describe("visitorKey", () => {
  // Keying on the IP alone put every learner behind one campus NAT or carrier
  // CGNAT into a single free allowance. The cookie is the visitor; the IP is a
  // ceiling over all of them (see ANON_IP_CEILING_MULTIPLIER).
  it("keys on the cookie and caps by the IP", () => {
    const a = visitorKey(withCookie("lp_visitor=aaaaaaaaaaaa"), "203.0.113.7");
    const b = visitorKey(withCookie("lp_visitor=bbbbbbbbbbbb"), "203.0.113.7");
    expect(a.key).toBe("visitor:aaaaaaaaaaaa");
    expect(b.key).toBe("visitor:bbbbbbbbbbbb");
    expect(a.ceilingKey).toBe("ip:203.0.113.7");
    expect(b.ceilingKey).toBe(a.ceilingKey);
    expect(a.setCookie).toBeUndefined();
  });

  it("has no ceiling when there is no IP to go on", () => {
    const v = visitorKey(withCookie("lp_visitor=abcdefgh1234"), "anonymous");
    expect(v.key).toBe("visitor:abcdefgh1234");
    expect(v.ceilingKey).toBeUndefined();
  });

  it("mints and sets a cookie when the visitor has none, still capped by the IP", () => {
    const v = visitorKey(new Request("https://x/"), "203.0.113.7");
    expect(v.key).toMatch(/^visitor:[0-9a-f]{32}$/);
    expect(v.setCookie).toMatch(/^lp_visitor=[0-9a-f]{32}; Path=\//);
    expect(v.ceilingKey).toBe("ip:203.0.113.7");
  });
});
