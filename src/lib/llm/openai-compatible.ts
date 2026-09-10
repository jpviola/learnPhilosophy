import type OpenAI from "openai";
import { buildSystemPrompt } from "~/lib/prompts/templates";
import { trimHistory } from "~/lib/agent/conversation";
import type { AskRequest } from "~/lib/agent/types";
import { createClient, modelFor } from "./openai-client";
import { limitsFor, DEFAULT_TIER } from "~/lib/billing/tiers";
import type { GROQ } from "./openai-client";

// One streaming adapter for every OpenAI-compatible provider (Groq, Nebius, a
// self-hosted model). Reasoning models emit <think> blocks; those are stripped
// downstream by the output filter as a safety net.

type Provider = typeof GROQ;

export async function callOpenAICompatible(
  provider: Provider,
  apiKey: string,
  req: AskRequest
): Promise<ReadableStream<Uint8Array>> {
  const client = createClient(provider, apiKey);
  const encoder = new TextEncoder();
  const history = trimHistory(req.history);

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: buildSystemPrompt(req) },
    ...history.map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: req.question },
  ];

  const stream = await client.chat.completions.create({
    model: modelFor(provider),
    max_tokens: limitsFor(req.tier ?? DEFAULT_TIER).maxTokens,
    stream: true,
    messages,
  });

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          const text = chunk.choices[0]?.delta?.content ?? "";
          if (text) controller.enqueue(encoder.encode(text));
        }
      } finally {
        controller.close();
      }
    },
    cancel() {
      stream.controller.abort();
    },
  });
}
