import { describe, it, expect } from "vitest";
import { visitorKey } from "./visitor";

const withCookie = (cookie: string) => new Request("https://x/", { headers: { cookie } });

describe("visitorKey", () => {
  // A caller controls its own cookie; if it outranked the IP, a fresh random
  // lp_visitor per request would reset the free allowance every time.
  it("keys on the IP even when a visitor cookie is sent", () => {
    const a = visitorKey(withCookie("lp_visitor=aaaaaaaaaaaa"), "203.0.113.7");
    const b = visitorKey(withCookie("lp_visitor=bbbbbbbbbbbb"), "203.0.113.7");
    expect(a.key).toBe("ip:203.0.113.7");
    expect(b.key).toBe(a.key);
    expect(a.setCookie).toBeUndefined();
  });

  it("falls back to the cookie when there is no IP", () => {
    expect(visitorKey(withCookie("lp_visitor=abcdefgh1234"), "anonymous").key).toBe(
      "visitor:abcdefgh1234"
    );
  });

  it("mints and sets a cookie when it has neither", () => {
    const v = visitorKey(new Request("https://x/"), "anonymous");
    expect(v.key).toMatch(/^visitor:[0-9a-f]{32}$/);
    expect(v.setCookie).toMatch(/^lp_visitor=[0-9a-f]{32}; Path=\//);
  });
});
