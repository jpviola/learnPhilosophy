import { createSignal, createMemo, createEffect, Show, For, onMount } from "solid-js";
import { useNavigate } from "@solidjs/router";
import clsx from "clsx";
import { useI18n } from "~/i18n";
import { useAsk, type AskContext } from "~/lib/useAsk";
import { mode, hydrateLearner } from "~/lib/learner";
import { tier, questionsLeft, runningLow, signedIn } from "~/lib/plus";
import { refreshMe } from "~/lib/auth";
import { PlusPanel } from "~/components/PlusPanel";
import { AuthPanel } from "~/components/AuthPanel";
import { searchTopics } from "~/lib/topics";
import { TutorControls } from "~/components/TutorControls";

export function GlobalChatBar() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = createSignal(false);
  const [showPlus, setShowPlus] = createSignal(false);
  const [showAuth, setShowAuth] = createSignal(false);

  onMount(() => {
    hydrateLearner();
    void refreshMe();
  });

  // No slug: the server grounds this surface in the general philosophy context.
  const context = (): AskContext => ({
    tools: true, // the tutor can navigate the graph and build paths
  });

  const ask = useAsk({ context, locale, mode });

  // The upsell opens by itself only when the day's allowance runs out.
  createEffect(() => {
    if (ask.quotaReached()) setShowPlus(true);
  });

  // Topics the tutor surfaced via tools; fall back to a keyword guess.
  const topicActions = createMemo(() =>
    ask.actions().filter((a) => a.type === "topic" && a.slug)
  );
  const pathAction = createMemo(() => ask.actions().find((a) => a.type === "path"));
  const fallbackTopic = createMemo(() => {
    if (ask.actions().length) return undefined;
    const q = ask.question().trim();
    return q ? searchTopics(q)[0] : undefined;
  });

  function go(slug: string) {
    navigate(`/topic/${slug}`);
    setOpen(false);
  }

  function send() {
    ask.submit(ask.question(), t("ask.errorGeneric"));
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div class="fixed bottom-5 right-5 z-50 print:hidden">
      {/* Collapsed launcher */}
      <Show when={!open()}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          class={clsx(
            "flex items-center gap-2 pl-3.5 pr-4 py-3 rounded-full",
            "bg-brand-primary text-white shadow-card-hover",
            "hover:opacity-95 transition-all duration-fast",
            "focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
          )}
        >
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 10h8M8 14h5m-9 7 3.5-2.5A2 2 0 0 1 10.7 18H17a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v14z" />
          </svg>
          <span class="text-sm font-semibold">{t("chat.open")}</span>
        </button>
      </Show>

      {/* Expanded panel */}
      <Show when={open()}>
        <div
          class={clsx(
            "w-[min(92vw,380px)] rounded-2xl overflow-hidden animate-scale-in",
            "bg-brand-surface border border-brand-border shadow-card-hover flex flex-col",
            "max-h-[min(80vh,620px)]"
          )}
          role="dialog"
          aria-label={t("chat.title")}
        >
          {/* Header */}
          <div class="flex items-center justify-between px-4 py-3 border-b border-brand-border bg-brand-chip/40">
            <div class="flex items-center gap-2">
              <span class="text-brand-primary" aria-hidden="true">✦</span>
              <span class="text-sm font-semibold text-brand-text">{t("chat.title")}</span>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAuth((v) => !v)}
                aria-expanded={showAuth()}
                class="text-[11px] px-2 py-0.5 rounded-pill border border-brand-border text-brand-muted hover:text-brand-text transition-colors duration-fast"
              >
                {signedIn() ? t("auth.account") : t("auth.signInShort")}
              </button>
              <button
                type="button"
                onClick={() => setShowPlus((v) => !v)}
                aria-expanded={showPlus()}
                class={clsx(
                  "text-[11px] px-2 py-0.5 rounded-pill border transition-colors duration-fast",
                  tier() === "plus"
                    ? "border-brand-primary text-brand-primary"
                    : "border-brand-border text-brand-muted hover:text-brand-text"
                )}
              >
                {tier() === "plus" ? t("plus.badgePlus") : t("plus.badgeFree")}
              </button>
            <button
              type="button"
              aria-label={t("chat.close")}
              onClick={() => setOpen(false)}
              class="text-brand-muted hover:text-brand-text transition-colors"
            >
              <svg class="w-4 h-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M4.707 3.293a1 1 0 0 0-1.414 1.414L6.586 8l-3.293 3.293a1 1 0 1 0 1.414 1.414L8 9.414l3.293 3.293a1 1 0 0 0 1.414-1.414L9.414 8l3.293-3.293a1 1 0 0 0-1.414-1.414L8 6.586 4.707 3.293z" />
              </svg>
            </button>
            </div>
          </div>

          <Show when={showAuth()}>
            <div class="px-4 pt-3">
              <AuthPanel onClose={() => setShowAuth(false)} />
            </div>
          </Show>

          <Show when={showPlus()}>
            <div class="px-4 pt-3">
              <PlusPanel
                onClose={() => setShowPlus(false)}
                triggeredByLimit={ask.quotaReached()}
                onSignIn={() => {
                  setShowPlus(false);
                  setShowAuth(true);
                }}
              />
            </div>
          </Show>

          {/* Messages */}
          <div class="flex-1 overflow-y-auto px-4 py-4 space-y-3 text-sm">
            <Show
              when={ask.asked()}
              fallback={<p class="text-brand-muted leading-relaxed">{t("chat.intro")}</p>}
            >
              <div class="flex justify-end">
                <div class="max-w-[85%] px-3 py-2 rounded-2xl rounded-tr-sm bg-brand-primary/10 border border-brand-primary/20 text-brand-text">
                  {ask.question()}
                </div>
              </div>

              <div class="rounded-2xl rounded-tl-sm p-3 bg-brand-chip/50 border border-brand-border text-brand-text leading-relaxed">
                <Show when={ask.loading() && !ask.answer()}>
                  <span class="text-xs text-brand-muted">{t("ask.thinking")}</span>
                </Show>
                <Show when={ask.error()}>
                  <p class="text-red-600 text-xs">{ask.error()}</p>
                </Show>
                <Show when={ask.answer()}>
                  <div class="prose-content space-y-2" innerHTML={ask.answerHtml()} />
                </Show>
              </div>

              {/* Learning path the tutor built */}
              <Show when={!ask.loading() && pathAction()}>
                {(path) => (
                  <div class="rounded-xl border border-brand-border bg-brand-surface p-3">
                    <p class="text-[11px] font-semibold uppercase tracking-wide text-brand-muted mb-2">
                      {t("path.title")}
                    </p>
                    <ol class="space-y-1.5">
                      <For each={path().steps}>
                        {(step, i) => (
                          <li>
                            <button
                              type="button"
                              onClick={() => go(step.slug)}
                              class="flex items-center gap-2 text-left text-xs text-brand-text hover:text-brand-primary w-full"
                            >
                              <span class="text-brand-muted font-mono">{i() + 1}.</span>
                              <span class="flex-1">{step.name}</span>
                              <span class="text-[10px] text-brand-muted uppercase">
                                {t(`path.${step.role}`)}
                              </span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ol>
                  </div>
                )}
              </Show>

              {/* Topics the tutor surfaced */}
              <Show when={!ask.loading() && topicActions().length > 0}>
                <div class="flex flex-wrap gap-2">
                  <For each={topicActions()}>
                    {(action) => (
                      <button
                        type="button"
                        onClick={() => go(action.slug!)}
                        class="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline"
                      >
                        <span aria-hidden="true">→</span>
                        {t("chat.openTopic", { name: action.name ?? action.slug ?? "" })}
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              {/* Fallback keyword suggestion when no tool actions */}
              <Show when={!ask.loading() && fallbackTopic()}>
                {(topic) => (
                  <button
                    type="button"
                    onClick={() => go(topic().slug)}
                    class="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline"
                  >
                    <span aria-hidden="true">→</span>
                    {t("chat.openTopic", { name: topic().name })}
                  </button>
                )}
              </Show>
            </Show>
          </div>

          {/* Controls + input */}
          <div class="border-t border-brand-border px-4 py-3 space-y-3">
            <TutorControls />
            <div class="relative">
              <textarea
                value={ask.question()}
                onInput={(e) => ask.setQuestion(e.currentTarget.value)}
                onKeyDown={handleKeyDown}
                placeholder={t("chat.placeholder")}
                rows={2}
                class={clsx(
                  "w-full resize-none rounded-xl px-3 py-2 pr-10 text-sm",
                  "bg-brand-bg border border-brand-border text-brand-text placeholder:text-brand-muted",
                  "focus:outline-none focus:ring-2 focus:ring-brand-primary/40 focus:border-brand-primary"
                )}
              />
              <button
                type="button"
                aria-label={t("chat.send")}
                disabled={!ask.question().trim() || ask.loading()}
                onClick={send}
                class={clsx(
                  "absolute bottom-2 right-2 w-7 h-7 rounded-lg flex items-center justify-center transition-all",
                  ask.question().trim() && !ask.loading()
                    ? "bg-brand-primary text-white hover:opacity-90"
                    : "bg-brand-chip text-brand-muted cursor-not-allowed"
                )}
              >
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                </svg>
              </button>
            </div>

            <Show when={runningLow()}>
              <button
                type="button"
                onClick={() => setShowPlus(true)}
                class="mt-2 w-full text-left text-[11px] text-brand-muted hover:text-brand-text"
              >
                {t("plus.questionsLeft", { left: String(questionsLeft()) })}
              </button>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
