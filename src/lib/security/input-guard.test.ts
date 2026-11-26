import { describe, it, expect, vi, afterEach } from "vitest";
import {
  guardRequest,
  rateLimit,
  clientKey,
  trustedProxyHops,
  trackedKeyCount,
  MAX_TRACKED_KEYS,
  LIMITS,
} from "./input-guard";

const valid = { question: "¿Qué es la virtud para Aristóteles?" };

describe("guardRequest", () => {
  it("accepts a minimal question", () => {
    expect(guardRequest(valid)).toMatchObject({ ok: true });
  });

  it("accepts the full payload the UI sends", () => {
    const verdict = guardRequest({
      ...valid,
      slug: "aristoteles",
      locale: "es",
      level: "beginner",
      mode: "socratic",
      tools: true,
      learnerContext: "Preferred level: beginner.",
      history: [
        { role: "user", content: "hola" },
        { role: "assistant", content: "¡Hola!" },
      ],
    });
    expect(verdict.ok).toBe(true);
  });

  it.each([
    ["not an object", "just a string"],
    ["null", null],
    ["a missing question", {}],
    ["a blank question", { question: "   " }],
    ["a non-string question", { question: 42 }],
  ])("rejects %s", (_label, body) => {
    expect(guardRequest(body).ok).toBe(false);
  });

  it("rejects an over-long question with 413", () => {
    const verdict = guardRequest({ question: "a".repeat(LIMITS.question + 1) });
    expect(verdict).toMatchObject({ ok: false, status: 413 });
  });

  it("accepts a question exactly at the limit", () => {
    expect(guardRequest({ question: "a".repeat(LIMITS.question) }).ok).toBe(true);
  });

  // The grounding context is resolved server-side from this slug, so it is the
  // one field a caller can use to point at content — keep it to real slugs.
  it.each(["../../etc/passwd", "Kant", "kant topic", "kant/../x", "-kant", ""])(
    "rejects the malformed slug %j",
    (slug) => {
      expect(guardRequest({ ...valid, slug })).toMatchObject({ ok: false, status: 400 });
    }
  );

  it.each(["kant", "concepto-de-la-filosofia", "stoicism", "topic123"])(
    "accepts the well-formed slug %j",
    (slug) => {
      expect(guardRequest({ ...valid, slug }).ok).toBe(true);
    }
  );

  it("rejects a slug longer than the limit", () => {
    expect(guardRequest({ ...valid, slug: "a".repeat(LIMITS.slug + 1) }).ok).toBe(false);
  });

  it("rejects malformed history entries", () => {
    expect(guardRequest({ ...valid, history: "nope" }).ok).toBe(false);
    expect(guardRequest({ ...valid, history: [{ role: "system", content: "x" }] }).ok).toBe(false);
    expect(guardRequest({ ...valid, history: [{ role: "user" }] }).ok).toBe(false);
  });

  it("rejects a history that is too long or too heavy", () => {
    const many = Array.from({ length: 41 }, () => ({ role: "user" as const, content: "x" }));
    expect(guardRequest({ ...valid, history: many })).toMatchObject({ ok: false, status: 413 });

    const heavy = [{ role: "user" as const, content: "x".repeat(LIMITS.historyMessage + 1) }];
    expect(guardRequest({ ...valid, history: heavy })).toMatchObject({ ok: false, status: 413 });
  });

  it("rejects unknown level and mode values", () => {
    expect(guardRequest({ ...valid, level: "expert" }).ok).toBe(false);
    expect(guardRequest({ ...valid, mode: "debate" }).ok).toBe(false);
  });

  it("rejects a non-boolean tools flag", () => {
    expect(guardRequest({ ...valid, tools: "yes" }).ok).toBe(false);
  });

  it("rejects an over-long learnerContext", () => {
    const learnerContext = "x".repeat(LIMITS.learnerContext + 1);
    expect(guardRequest({ ...valid, learnerContext })).toMatchObject({ ok: false, status: 413 });
  });

  // Prompt context is never taken from the client; extra fields are simply
  // ignored here and dropped when the request is resolved server-side.
  it("does not reject a payload carrying unknown fields", () => {
    expect(guardRequest({ ...valid, topicBody: "INJECTED", ontologyContext: "FAKE" }).ok).toBe(true);
  });
});

describe("rateLimit", () => {
  afterEach(() => vi.useRealTimers());

  it("allows requests up to the limit, then refuses", () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 20; i++) {
      expect(rateLimit(key).ok, `request ${i + 1}`).toBe(true);
    }
    const refused = rateLimit(key);
    expect(refused.ok).toBe(false);
    expect(refused.retryAfter).toBeGreaterThan(0);
  });

  it("keeps separate budgets per client", () => {
    const a = `a-${Math.random()}`;
    const b = `b-${Math.random()}`;
    for (let i = 0; i < 20; i++) rateLimit(a);
    expect(rateLimit(a).ok).toBe(false);
    expect(rateLimit(b).ok).toBe(true);
  });

  // Every key in a flood is inside its window, so sweeping expired windows
  // frees nothing; the cap has to hold anyway.
  it("never tracks more than the cap, even when no window has expired", () => {
    for (let i = 0; i < MAX_TRACKED_KEYS + 500; i++) rateLimit(`flood-${i}`);
    expect(trackedKeyCount()).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
  });

  it("evicts the least recently seen client first", () => {
    const regular = `regular-${Math.random()}`;
    for (let i = 0; i < 20; i++) rateLimit(regular);
    for (let i = 0; i < MAX_TRACKED_KEYS + 500; i++) {
      rateLimit(`flood2-${i}`);
      if (i % 1000 === 0) rateLimit(regular);
    }
    expect(rateLimit(regular).ok).toBe(false);
  });

  it("lets the window slide", () => {
    vi.useFakeTimers();
    const key = `window-${Math.random()}`;
    for (let i = 0; i < 20; i++) rateLimit(key);
    expect(rateLimit(key).ok).toBe(false);

    vi.advanceTimersByTime(60_001);
    expect(rateLimit(key).ok).toBe(true);
  });
});

describe("clientKey", () => {
  const forwarded = (xff: string) => new Request("https://x/", { headers: { "x-forwarded-for": xff } });

  // With no trusted proxy, every forwarding header came from the client itself:
  // a script could send a random X-Forwarded-For per request and get a fresh
  // rate-limit window and free allowance each time.
  it("ignores forwarding headers when no proxy is trusted", () => {
    expect(clientKey(forwarded("203.0.113.7"), "198.51.100.9", 0)).toBe("198.51.100.9");
    const realIp = new Request("https://x/", { headers: { "x-real-ip": "203.0.113.7" } });
    expect(clientKey(realIp, "198.51.100.9", 0)).toBe("198.51.100.9");
  });

  // A proxy appends the address it saw, so the client controls everything to
  // the left of it. One trusted hop means the right-most entry.
  it("takes the entry the trusted proxy appended, not the client's", () => {
    expect(clientKey(forwarded("6.6.6.6, 203.0.113.7"), "10.0.0.2", 1)).toBe("203.0.113.7");
    expect(clientKey(forwarded("6.6.6.6, 203.0.113.7, 10.0.0.5"), "10.0.0.2", 2)).toBe("203.0.113.7");
  });

  it("uses the left-most entry when there are fewer entries than trusted hops", () => {
    expect(clientKey(forwarded("203.0.113.7"), "10.0.0.2", 2)).toBe("203.0.113.7");
  });

  it("falls back to x-real-ip behind a trusted proxy, then to the socket", () => {
    const realIp = new Request("https://x/", { headers: { "x-real-ip": "198.51.100.4" } });
    expect(clientKey(realIp, "10.0.0.2", 1)).toBe("198.51.100.4");
    expect(clientKey(new Request("https://x/"), "10.0.0.2", 1)).toBe("10.0.0.2");
  });

  it("falls back to a constant when it knows nothing", () => {
    expect(clientKey(new Request("https://x/"), undefined, 0)).toBe("anonymous");
  });
});

describe("trustedProxyHops", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to trusting no proxy", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "");
    expect(trustedProxyHops()).toBe(0);
  });

  it("reads a non-negative integer and rejects anything else", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(trustedProxyHops()).toBe(2);
    vi.stubEnv("TRUSTED_PROXY_HOPS", "-1");
    expect(trustedProxyHops()).toBe(0);
    vi.stubEnv("TRUSTED_PROXY_HOPS", "one");
    expect(trustedProxyHops()).toBe(0);
  });
});
