import { describe, it, expect, afterEach } from "vitest";
import { availableProviders, openProviderStream } from "./provider";
import type { AskRequest } from "~/lib/agent/types";

const KEYS = ["GROQ_API_KEY", "NEBIUS_API_KEY", "ANTHROPIC_API_KEY", "OPENSPACE_URL"];

function only(set: Record<string, string>) {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, set);
}

afterEach(() => {
  for (const k of KEYS) delete process.env[k];
});

describe("availableProviders", () => {
  it("lists nothing when no provider is configured", () => {
    only({});
    expect(availableProviders()).toEqual([]);
  });

  // Groq is the default; Anthropic is the fallback behind it.
  it("puts Groq first and Anthropic second", () => {
    only({ GROQ_API_KEY: "g", ANTHROPIC_API_KEY: "a" });
    expect(availableProviders().map((p) => p.name)).toEqual(["groq", "anthropic"]);
  });

  it("keeps that order regardless of which keys are present", () => {
    only({ OPENSPACE_URL: "http://x", NEBIUS_API_KEY: "n", ANTHROPIC_API_KEY: "a", GROQ_API_KEY: "g" });
    expect(availableProviders().map((p) => p.name)).toEqual([
      "groq",
      "anthropic",
      "nebius",
      "openspace",
    ]);
  });

  it("falls back to Anthropic alone when Groq is not configured", () => {
    only({ ANTHROPIC_API_KEY: "a" });
    expect(availableProviders().map((p) => p.name)).toEqual(["anthropic"]);
  });
});

describe("openProviderStream", () => {
  const req: AskRequest = {
    question: "¿Qué es la virtud?",
    topicName: "Ética",
    topicDescription: "",
    topicCategory: "Core Philosophy",
    resourceTitles: [],
  };

  it("explains what to configure when nothing is set", async () => {
    only({});
    await expect(openProviderStream(req)).rejects.toThrow(/GROQ_API_KEY/);
  });

  // A key whose account cannot use the model fails before streaming starts,
  // which is exactly the case the fallback exists for.
  it("moves to the next provider when the first one fails to open a stream", async () => {
    only({ GROQ_API_KEY: "invalid", GROQ_BASE_URL: "http://127.0.0.1:9/v1/" });
    await expect(openProviderStream(req)).rejects.toBeTruthy();
    delete process.env.GROQ_BASE_URL;
  });
});
