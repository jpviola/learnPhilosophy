import { callOpenAICompatible } from "./openai-compatible";
import { callAnthropic } from "./anthropic";
import { callOpenSpace } from "./openspace";
import { GROQ, NEBIUS, apiKeyFor } from "./openai-client";
import type { AskRequest } from "~/lib/agent/types";
import { limitsFor, DEFAULT_TIER } from "~/lib/billing/tiers";

type ProviderFn = (req: AskRequest) => Promise<ReadableStream<Uint8Array>>;

interface Provider {
  name: string;
  call: ProviderFn;
}

/**
 * Providers available given the current environment, in priority order:
 * Groq first (fast and cheap), then Anthropic as the fallback, then Nebius and
 * OpenSpace if either is configured.
 */
export function availableProviders(): Provider[] {
  const list: Provider[] = [];

  const groq = apiKeyFor(GROQ);
  if (groq) list.push({ name: "groq", call: (r) => callOpenAICompatible(GROQ, groq, r) });

  const anthropic = process.env.ANTHROPIC_API_KEY;
  if (anthropic) list.push({ name: "anthropic", call: (r) => callAnthropic(anthropic, r) });

  const nebius = apiKeyFor(NEBIUS);
  if (nebius) list.push({ name: "nebius", call: (r) => callOpenAICompatible(NEBIUS, nebius, r) });

  const openspace = process.env.OPENSPACE_URL;
  if (openspace) list.push({ name: "openspace", call: (r) => callOpenSpace(openspace, r) });

  return list;
}

export interface ProviderStream {
  provider: string;
  stream: ReadableStream<Uint8Array>;
}

/**
 * Moves the tier's preferred provider to the front — Plus answers are served by
 * Claude, the free tier by Groq. The rest of the chain stays in place behind it,
 * so a plan still degrades to a working answer rather than an error when its
 * provider is unavailable.
 */
export function orderForTier(providers: Provider[], req: AskRequest): Provider[] {
  const limits = limitsFor(req.tier ?? DEFAULT_TIER);
  const preferred = limits.preferredProvider;
  const first = providers.filter((p) => p.name === preferred);
  const ordered =
    first.length > 0 ? [...first, ...providers.filter((p) => p.name !== preferred)] : providers;
  if (limits.fallbackToAnthropic || preferred === "anthropic") return ordered;
  // Anthropic only when nothing cheaper is configured at all — never as the
  // fallback for a cheaper provider that is failing.
  const cheaper = ordered.filter((p) => p.name !== "anthropic");
  return cheaper.length > 0 ? cheaper : ordered;
}

/**
 * Tries each available provider in order until one successfully opens a stream.
 * This is a runtime fallback: if the primary fails *before* streaming begins
 * (auth, a model the account can't use, network, rate limit), the next provider
 * is attempted. Errors that occur mid-stream are not recovered — the stream is
 * already committed to the client.
 */
export async function openProviderStream(req: AskRequest): Promise<ProviderStream> {
  const providers = orderForTier(availableProviders(), req);
  if (providers.length === 0) {
    throw new Error(
      "No LLM provider configured. Set GROQ_API_KEY, ANTHROPIC_API_KEY, NEBIUS_API_KEY, or OPENSPACE_URL."
    );
  }

  let lastError: unknown;
  for (const provider of providers) {
    try {
      const stream = await provider.call(req);
      return { provider: provider.name, stream };
    } catch (err) {
      lastError = err;
      console.warn(`[llm] provider "${provider.name}" failed, trying next:`, err);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("All LLM providers failed");
}
