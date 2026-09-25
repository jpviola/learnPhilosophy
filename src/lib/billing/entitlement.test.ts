import { describe, it, expect } from "vitest";
import { sessionTokenFromCookie, isEntitled } from "./entitlement";

const NOW = new Date("2026-09-10T12:00:00Z");
const FUTURE = "2026-10-10T12:00:00Z";
const PAST = "2026-09-09T12:00:00Z";

describe("sessionTokenFromCookie", () => {
  it("finds the session token", () => {
    expect(sessionTokenFromCookie("__Secure-neon-auth.session_token=abc123")).toBe("abc123");
  });

  it("finds it among other cookies", () => {
    expect(
      sessionTokenFromCookie("lp_locale=es; __Secure-neon-auth.session_token=abc123; other=1")
    ).toBe("abc123");
  });

  // Neon Auth prefixes its own cookie; Better Auth's default name never
  // reaches this origin, so matching it would only accept a hand-set cookie.
  it("ignores Better Auth's default cookie name", () => {
    expect(sessionTokenFromCookie("better-auth.session_token=abc123")).toBeUndefined();
    expect(sessionTokenFromCookie("__Secure-better-auth.session_token=abc123")).toBeUndefined();
  });

  // Better Auth appends a signature; only the token half is stored in the db.
  it("drops the signature", () => {
    expect(sessionTokenFromCookie("__Secure-neon-auth.session_token=abc123.SIGNATURE")).toBe("abc123");
  });

  it("decodes url-encoded values", () => {
    expect(sessionTokenFromCookie("__Secure-neon-auth.session_token=abc123%2Esig")).toBe("abc123");
  });

  it.each([
    ["no cookie header", null],
    ["an empty header", ""],
    ["unrelated cookies", "lp_locale=es; lp_tier=plus"],
    ["an empty token", "__Secure-neon-auth.session_token="],
  ])("returns nothing for %s", (_label, cookie) => {
    expect(sessionTokenFromCookie(cookie)).toBeUndefined();
  });

  // A cookie the visitor sets themselves must not be mistaken for a session.
  it("is not fooled by a lookalike cookie name", () => {
    expect(sessionTokenFromCookie("x__Secure-neon-auth.session_token=fake")).not.toBe("fake");
  });

  // decodeURIComponent throws URIError on a bad escape. Before this guard, one
  // malformed cookie 500'd every request until the visitor cleared their cookies.
  it.each(["%zz", "%", "abc%E0%A4%A", "100%"])(
    "treats the malformed value %j as not signed in instead of throwing",
    (value) => {
      expect(() => sessionTokenFromCookie(`__Secure-neon-auth.session_token=${value}`)).not.toThrow();
      expect(sessionTokenFromCookie(`__Secure-neon-auth.session_token=${value}`)).toBeUndefined();
    }
  );
});

describe("isEntitled", () => {
  it("grants Plus for an active subscription inside its period", () => {
    expect(isEntitled({ tier: "plus", status: "active", current_period_end: FUTURE }, NOW)).toBe(
      true
    );
  });

  it("grants Plus when no period end is recorded", () => {
    expect(isEntitled({ tier: "plus", status: "active", current_period_end: null }, NOW)).toBe(true);
  });

  // The case that would quietly give away Claude: the row still says "active"
  // but the month it paid for is over.
  it("refuses an active row whose period has lapsed", () => {
    expect(isEntitled({ tier: "plus", status: "active", current_period_end: PAST }, NOW)).toBe(
      false
    );
  });

  // ...and its mirror image: cancelling should not cut access mid-month. The
  // providers report a cancellation the moment it is requested, not when the
  // paid period runs out.
  it("keeps Plus for a cancelled row until its paid period ends", () => {
    expect(isEntitled({ tier: "plus", status: "canceled", current_period_end: FUTURE }, NOW)).toBe(
      true
    );
    expect(isEntitled({ tier: "plus", status: "canceled", current_period_end: PAST }, NOW)).toBe(
      false
    );
  });

  // Unlike an active row, a cancelled one with no recorded end has nothing
  // left that it paid for.
  it("refuses a cancelled row with no period end", () => {
    expect(isEntitled({ tier: "plus", status: "canceled", current_period_end: null }, NOW)).toBe(
      false
    );
  });

  it.each([
    ["past_due", { tier: "plus", status: "past_due", current_period_end: FUTURE }],
    ["inactive", { tier: "plus", status: "inactive", current_period_end: FUTURE }],
    ["free tier", { tier: "free", status: "active", current_period_end: FUTURE }],
    ["no row at all", { tier: null, status: null, current_period_end: null }],
  ])("refuses %s", (_label, row) => {
    expect(isEntitled(row, NOW)).toBe(false);
  });
});
