import { createSignal, createMemo, onCleanup } from "solid-js";
import { renderMarkdown } from "~/lib/markdown";
import { level, buildLearnerContext, recordQuestion } from "~/lib/learner";
import { refreshUsage } from "~/lib/plus";
import type { Locale } from "~/i18n/locale";
import type { ChatMessage, TutorMode } from "~/lib/agent/types";
import type { TutorAction } from "~/lib/agent/tools/registry";

export interface AskContext {
  /** Topic the learner is asking from; omit for a general (untethered) chat. */
  slug?: string;
  /** Enable tool use (topic navigation + learning paths) for this surface. */
  tools?: boolean;
}

/**
 * Shared chat logic for the topic panel and the global chat bar: streams an
 * answer from /api/ask, tracks history, and personalizes the request with the
 * learner's level and memory. Presentation stays in the components.
 *
 * The request carries only the question and the learner's own preferences — the
 * tutor's grounding context is looked up server-side from `slug`.
 */
export function useAsk(opts: {
  context: () => AskContext;
  locale: () => Locale;
  mode: () => TutorMode;
}) {
  const [question, setQuestion] = createSignal("");
  const [answer, setAnswer] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [asked, setAsked] = createSignal(false);
  const [history, setHistory] = createSignal<ChatMessage[]>([]);
  const [actions, setActions] = createSignal<TutorAction[]>([]);
  // Set when the day's allowance is spent, so the UI can offer the upgrade
  // instead of showing a generic error.
  const [quotaReached, setQuotaReached] = createSignal(false);

  let abortController: AbortController | null = null;
  onCleanup(() => abortController?.abort());

  const answerHtml = createMemo(() => {
    const raw = answer();
    if (!raw) return "";
    // Model output is untrusted (prompt injection, poisoned corpus passages) and
    // lands in innerHTML on the origin that holds the session — always sanitize.
    try {
      return renderMarkdown(raw);
    } catch {
      return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
  });

  async function submit(q: string, errorFallback: string) {
    const trimmed = q.trim();
    if (!trimmed || loading()) return;

    abortController?.abort();
    abortController = new AbortController();

    setQuestion(trimmed);
    setAnswer("");
    setError(null);
    setLoading(true);
    setAsked(true);
    setActions([]);
    setQuotaReached(false);
    recordQuestion(trimmed);

    try {
      const ctx = opts.context();
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortController.signal,
        body: JSON.stringify({
          question: trimmed,
          ...ctx,
          history: history(),
          locale: opts.locale(),
          level: level(),
          mode: opts.mode(),
          learnerContext: buildLearnerContext(),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.reason === "quota") { setQuotaReached(true); refreshUsage(); }
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      refreshUsage();

      // Tutor navigation actions arrive in a header before the streamed body.
      const actionsHeader = res.headers.get("X-Tutor-Actions");
      if (actionsHeader) {
        try {
          setActions(JSON.parse(decodeURIComponent(actionsHeader)) as TutorAction[]);
        } catch {
          /* ignore malformed action header */
        }
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        setAnswer((prev) => prev + decoder.decode(value, { stream: true }));
      }

      setHistory((prev) => [
        ...prev,
        { role: "user", content: trimmed },
        { role: "assistant", content: answer() },
      ]);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError((err as Error).message ?? errorFallback);
    } finally {
      setLoading(false);
    }
  }

  /** Clears the current answer but keeps the conversation history. */
  function reset() {
    abortController?.abort();
    setAnswer("");
    setError(null);
    setAsked(false);
    setQuestion("");
    setActions([]);
  }

  /** Resets everything, including history (e.g. when the topic changes). */
  function resetConversation() {
    reset();
    setHistory([]);
  }

  return {
    question,
    setQuestion,
    answer,
    answerHtml,
    loading,
    error,
    asked,
    history,
    actions,
    quotaReached,
    submit,
    reset,
    resetConversation,
  };
}
