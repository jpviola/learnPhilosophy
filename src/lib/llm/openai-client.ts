import OpenAI from "openai";

// Several providers speak the OpenAI chat-completions API, so they share one
// client factory. Each has a default model and an overridable base URL — the
// override lets the same code point at a self-hosted model or a test stub.

interface CompatibleProvider {
  /** Env var holding the key. Its presence is what enables the provider. */
  keyVar: string;
  baseUrlVar: string;
  modelVar: string;
  defaultBaseUrl: string;
  defaultModel: string;
}

export const GROQ: CompatibleProvider = {
  keyVar: "GROQ_API_KEY",
  baseUrlVar: "GROQ_BASE_URL",
  modelVar: "GROQ_MODEL",
  defaultBaseUrl: "https://api.groq.com/openai/v1/",
  // Groq gates models per organization: if this one 403s with "blocked at the
  // organization level", enable it in the Groq console or set GROQ_MODEL.
  defaultModel: "openai/gpt-oss-120b",
};

export const NEBIUS: CompatibleProvider = {
  keyVar: "NEBIUS_API_KEY",
  baseUrlVar: "NEBIUS_BASE_URL",
  modelVar: "NEBIUS_MODEL",
  defaultBaseUrl: "https://api.tokenfactory.nebius.com/v1/",
  defaultModel: "MiniMaxAI/MiniMax-M2.5-fast",
};

export function apiKeyFor(provider: CompatibleProvider): string | undefined {
  return process.env[provider.keyVar];
}

export function modelFor(provider: CompatibleProvider): string {
  return process.env[provider.modelVar] || provider.defaultModel;
}

export function createClient(provider: CompatibleProvider, apiKey: string): OpenAI {
  return new OpenAI({
    baseURL: process.env[provider.baseUrlVar] || provider.defaultBaseUrl,
    apiKey,
  });
}

/** The OpenAI-compatible provider to use, in priority order. */
export function preferredCompatibleProvider():
  | { provider: CompatibleProvider; apiKey: string }
  | undefined {
  for (const provider of [GROQ, NEBIUS]) {
    const apiKey = apiKeyFor(provider);
    if (apiKey) return { provider, apiKey };
  }
  return undefined;
}
