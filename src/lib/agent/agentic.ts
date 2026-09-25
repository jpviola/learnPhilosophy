import type OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt } from "~/lib/prompts/templates";
import { trimHistory } from "./conversation";
import { TOOLS, executeTool, dedupeActions, type TutorAction } from "./tools/registry";
import type { AskRequest } from "./types";
import { limitsFor, DEFAULT_TIER } from "~/lib/billing/tiers";
import { createClient, modelFor, preferredCompatibleProvider } from "~/lib/llm/openai-client";
import { anthropicModel } from "~/lib/llm/anthropic-client";

// Tool-using ("agentic") tutor turn: the model may call topic-graph tools
// (search/related/learning-path) across a few rounds, then produces the final
// answer (streamed). Tool calls also yield `actions` — topics and a learning
// path — surfaced to the UI so the user can navigate from the chat.

const MAX_ROUNDS = 4;

function maxTokensFor(req: AskRequest): number {
  return limitsFor(req.tier ?? DEFAULT_TIER).maxTokens;
}

export interface AgenticResult {
  provider: string;
  stream: ReadableStream<Uint8Array>;
  actions: TutorAction[];
}

const encoder = new TextEncoder();

function singleChunkStream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      if (text) controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

/**
 * Runs a tool-enabled turn, on the provider the plan pays for.
 *
 * The tool-using path has to honour the tier the same way `openProviderStream`
 * does: the global chat bar always sets `tools: true`, so routing this loop
 * blindly to the cheapest provider would mean a Plus subscriber never actually
 * gets Claude — the one thing the plan advertises.
 */
export async function runAgenticTurn(req: AskRequest): Promise<AgenticResult> {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const compatible = preferredCompatibleProvider();
  const limits = limitsFor(req.tier ?? DEFAULT_TIER);
  const preferred = limits.preferredProvider;

  // Same rule as `orderForTier`: a plan without the Anthropic fallback only
  // reaches Claude when no cheaper tool-capable provider is configured.
  const anthropicAllowed =
    preferred === "anthropic" || limits.fallbackToAnthropic || !compatible;
  const anthropicRun = anthropicKey && anthropicAllowed
    ? { name: "anthropic", run: () => runAnthropicAgentic(req, anthropicKey) }
    : undefined;
  const compatibleRun = compatible
    ? { name: "compatible", run: () => runOpenAIAgentic(req, compatible) }
    : undefined;

  // Preferred first, the other as the fallback — so a plan still gets a
  // tool-using answer when its own provider is unavailable, rather than
  // dropping to a plain one.
  const attempts = (
    preferred === "anthropic" ? [anthropicRun, compatibleRun] : [compatibleRun, anthropicRun]
  ).filter((a): a is NonNullable<typeof a> => Boolean(a));

  if (attempts.length === 0) throw new Error("No tool-capable provider configured");

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      return await attempt.run();
    } catch (err) {
      lastError = err;
      console.warn(`[agentic] ${attempt.name} provider failed, trying next:`, err);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("All tool-capable providers failed");
}

// ── OpenAI-compatible (Nebius) ───────────────────────────────

async function runOpenAIAgentic(
  req: AskRequest,
  compatible: NonNullable<ReturnType<typeof preferredCompatibleProvider>>
): Promise<AgenticResult> {
  const { provider, apiKey } = compatible;
  const name = provider.keyVar === "GROQ_API_KEY" ? "groq" : "nebius";
  const client = createClient(provider, apiKey);
  const model = modelFor(provider);

  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = TOOLS.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters as any },
  }));

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: buildSystemPrompt(req) },
    ...trimHistory(req.history).map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: req.question },
  ];

  const actions: TutorAction[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const resp = await client.chat.completions.create({
      model,
      max_tokens: maxTokensFor(req),
      messages,
      tools,
      tool_choice: "auto",
    });
    const msg = resp.choices[0]?.message;
    if (!msg) break;

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      return { provider: name, actions: dedupeActions(actions), stream: singleChunkStream(msg.content ?? "") };
    }

    messages.push(msg as OpenAI.Chat.Completions.ChatCompletionMessageParam);
    for (const call of msg.tool_calls) {
      // We only ever declare function tools, but the API type also allows
      // "custom" calls — answer them so the tool_call/tool_result pairing stays
      // valid instead of leaving the conversation malformed.
      if (call.type !== "function") {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ error: "Unsupported tool call type" }),
        });
        continue;
      }

      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        /* leave args empty on malformed JSON */
      }
      const outcome = executeTool(call.function.name, args);
      actions.push(...outcome.actions);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(outcome.result) });
    }
  }

  // Tools exhausted the round budget — force a final answer (no tools), streamed.
  const stream = await client.chat.completions.create({
    model,
    max_tokens: maxTokensFor(req),
    stream: true,
    messages,
  });
  const bytes = new ReadableStream<Uint8Array>({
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
  return { provider: name, actions: dedupeActions(actions), stream: bytes };
}

// ── Anthropic ────────────────────────────────────────────────

async function runAnthropicAgentic(req: AskRequest, apiKey: string): Promise<AgenticResult> {
  const client = new Anthropic({ apiKey });
  const system = buildSystemPrompt(req);
  const tools = TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));

  const messages: Anthropic.MessageParam[] = [
    ...trimHistory(req.history).map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: req.question },
  ];

  const actions: TutorAction[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const resp = await client.messages.create({
      model: anthropicModel(),
      max_tokens: maxTokensFor(req),
      system,
      messages,
      tools: tools as any,
    });

    if (resp.stop_reason !== "tool_use") {
      const text = resp.content
        .filter((b) => b.type === "text")
        .map((b) => (b as { text: string }).text)
        .join("");
      return { provider: "anthropic", actions: dedupeActions(actions), stream: singleChunkStream(text) };
    }

    messages.push({ role: "assistant", content: resp.content });
    const toolResults: unknown[] = [];
    for (const block of resp.content) {
      if (block.type === "tool_use") {
        const outcome = executeTool(block.name, (block.input ?? {}) as Record<string, unknown>);
        actions.push(...outcome.actions);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify(outcome.result),
        });
      }
    }
    messages.push({ role: "user", content: toolResults as any });
  }

  const stream = client.messages.stream({ model: anthropicModel(), max_tokens: maxTokensFor(req), system, messages });
  const bytes = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          if (chunk.type === "content_block_delta" && chunk.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(chunk.delta.text));
          }
        }
      } finally {
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });
  return { provider: "anthropic", actions: dedupeActions(actions), stream: bytes };
}
