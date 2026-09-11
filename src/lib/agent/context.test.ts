import { describe, it, expect } from "vitest";
import { resolveAskRequest, resolveTutorContext } from "./context";
import type { AskPayload } from "./types";

// A payload with every field set, so the round-trip test below notices when a
// new field is added to AskPayload but not to the explicit copy in
// resolveAskRequest — which is exactly how `tier` was silently dropped once.
const FULL_PAYLOAD: Required<Omit<AskPayload, "locale">> & { locale: "es" } = {
  question: "¿Qué es la virtud?",
  slug: "kant",
  history: [{ role: "user", content: "hola" }],
  locale: "es",
  level: "beginner",
  mode: "socratic",
  learnerContext: "Preferred level: beginner.",
  tools: true,
  tier: "plus",
};

describe("resolveAskRequest", () => {
  it("carries every payload field through to the pipeline", () => {
    const resolved = resolveAskRequest(FULL_PAYLOAD, "es", "plus") as unknown as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(FULL_PAYLOAD)) {
      expect(resolved[key], `payload field "${key}" was dropped`).toEqual(value);
    }
  });

  // The tier is the one field that must NOT come from the payload: it is what
  // decides who gets Claude.
  it("takes the tier from the argument, not the request body", () => {
    const claimed = { ...FULL_PAYLOAD, tier: "plus" as const };
    expect(resolveAskRequest(claimed, "es", "free").tier).toBe("free");
    expect(resolveAskRequest({ ...claimed, tier: "free" as const }, "es", "plus").tier).toBe("plus");
  });

  it("drops fields the client invented", () => {
    const resolved = resolveAskRequest(
      { ...FULL_PAYLOAD, topicBody: "INJECTED", ontologyContext: "FAKE" } as AskPayload,
      "es",
      "free"
    );
    expect(resolved.topicBody).not.toBe("INJECTED");
    expect(resolved.ontologyContext).not.toBe("FAKE");
  });

  it("resolves the grounding context from the slug", () => {
    const resolved = resolveAskRequest({ question: "¿Y el deber?", slug: "kant" }, "es", "free");
    expect(resolved.topicName).toBe("Kant");
    expect(resolved.topicBody).toBeTruthy();
    expect(resolved.ontologyContext).toContain("ONTOLOGY");
  });

  it("uses the locale the route resolved, not the one in the payload", () => {
    const resolved = resolveAskRequest({ ...FULL_PAYLOAD, locale: "es" }, "en", "free");
    expect(resolved.locale).toBe("en");
  });
});

describe("resolveTutorContext", () => {
  it("grounds an untethered question in the corpus", () => {
    const ctx = resolveTutorContext(undefined, "es", "¿Qué es el imperativo categórico?");
    expect(ctx.bodyIsPassages).toBe(true);
    expect(ctx.topicBody).toContain("[Kant]");
  });

  it("degrades an unknown slug to the general context", () => {
    const ctx = resolveTutorContext("no-existe", "es", "¿Qué es la virtud?");
    expect(ctx.bodyIsPassages).toBe(true);
  });
});
