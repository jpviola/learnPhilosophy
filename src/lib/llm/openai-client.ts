import OpenAI from "openai";

// One place to build the OpenAI-compatible client (Nebius by default). The base
// URL is overridable so the same code can point at any OpenAI-compatible
// endpoint — a self-hosted model, or a stub in tests.

const DEFAULT_BASE_URL = "https://api.tokenfactory.nebius.com/v1/";
export const DEFAULT_NEBIUS_MODEL = "MiniMaxAI/MiniMax-M2.5-fast";

export function nebiusBaseUrl(): string {
  return process.env.NEBIUS_BASE_URL || DEFAULT_BASE_URL;
}

export function nebiusModel(): string {
  return process.env.NEBIUS_MODEL || DEFAULT_NEBIUS_MODEL;
}

export function createNebiusClient(apiKey: string): OpenAI {
  return new OpenAI({ baseURL: nebiusBaseUrl(), apiKey });
}
