import { createSignal, Show, For } from "solid-js";
import clsx from "clsx";
import { useI18n } from "~/i18n";
import {
  PRICES,
  LAUNCH_DISCOUNT_PERCENT,
  defaultCurrency,
  formatPrice,
  checkoutUrl,
  limitsFor,
  type Currency,
} from "~/lib/billing/tiers";
import { tier, signedIn, questionsLeft, questionsLimit } from "~/lib/plus";
import { me } from "~/lib/auth";

// The upsell lives inside the chat bar rather than on a pricing page: the moment
// someone runs out of questions is the moment the plan means something.

interface PlusPanelProps {
  onClose: () => void;
  /** Rendered because the learner hit the daily cap, rather than by choice. */
  triggeredByLimit?: boolean;
  /** Opens the account panel: buying requires an account to attach the plan to. */
  onSignIn?: () => void;
}

export function PlusPanel(props: PlusPanelProps) {
  const { t, locale } = useI18n();
  const [currency, setCurrency] = createSignal<Currency>(defaultCurrency(locale()));

  const price = () => PRICES[currency()];
  // The checkout carries the account id so the webhook knows whose plan to
  // activate; without a session there is nothing to attach a payment to, which
  // is why the button below asks for an account first.
  const checkout = () => checkoutUrl(currency(), me().userId ?? undefined);

  const freeLimits = limitsFor("free");
  const plusLimits = limitsFor("plus");

  const benefits = () => [
    t("plus.benefitClaude"),
    t("plus.benefitQuestions", { count: String(plusLimits.questionsPerDay) }),
    t("plus.benefitDepth"),
    t("plus.benefitTranslations"),
  ];

  return (
    <div
      class="rounded-xl border border-brand-border bg-brand-surface p-4 shadow-card"
      role="region"
      aria-label={t("plus.title")}
    >
      <div class="flex items-start justify-between gap-3 mb-3">
        <div>
          <p class="text-sm font-semibold text-brand-text flex items-center gap-2">
            <span aria-hidden="true">✦</span>
            {t("plus.title")}
          </p>
          <p class="text-xs text-brand-muted mt-0.5">
            {props.triggeredByLimit
              ? t("plus.limitReached", { limit: String(freeLimits.questionsPerDay) })
              : t("plus.subtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={props.onClose}
          aria-label={t("plus.close")}
          class="text-brand-muted hover:text-brand-text text-lg leading-none px-1"
        >
          ×
        </button>
      </div>

      {/* Launch price */}
      <div class="rounded-lg bg-brand-chip border border-brand-border px-3 py-2.5 mb-3">
        <div class="flex items-baseline gap-2 flex-wrap">
          <span class="text-xl font-bold text-brand-text">
            {formatPrice(price().launch, currency(), locale())}
          </span>
          <span class="text-sm text-brand-muted line-through">
            {formatPrice(price().regular, currency(), locale())}
          </span>
          <span class="text-xs text-brand-muted">{t("plus.perMonth")}</span>
          <span class="text-[11px] font-semibold px-2 py-0.5 rounded-pill bg-brand-primary/15 text-brand-primary">
            {t("plus.launchBadge", { percent: String(LAUNCH_DISCOUNT_PERCENT) })}
          </span>
        </div>

        <div class="flex items-center gap-1 mt-2" role="group" aria-label={t("plus.currency")}>
          <For each={["ARS", "USD"] as Currency[]}>
            {(c) => (
              <button
                type="button"
                onClick={() => setCurrency(c)}
                aria-pressed={currency() === c}
                class={clsx(
                  "text-[11px] px-2 py-0.5 rounded-pill border transition-colors duration-fast",
                  currency() === c
                    ? "border-brand-primary text-brand-primary"
                    : "border-brand-border text-brand-muted hover:text-brand-text"
                )}
              >
                {c}
              </button>
            )}
          </For>
        </div>
      </div>

      {/* What you get */}
      <ul class="space-y-1.5 mb-3">
        <For each={benefits()}>
          {(b) => (
            <li class="text-xs text-brand-text flex items-start gap-2">
              <span class="text-brand-primary mt-0.5" aria-hidden="true">
                ✓
              </span>
              <span>{b}</span>
            </li>
          )}
        </For>
      </ul>

      <p class="text-[11px] text-brand-muted mb-3">
        {t("plus.freeSummary", {
          questions: String(freeLimits.questionsPerDay),
          left: String(questionsLeft()),
          limit: String(questionsLimit()),
        })}
      </p>

      {/* Checkout — or an honest note that there isn't one yet */}
      <Show
        when={checkout()}
        fallback={
          <p class="text-xs text-brand-muted rounded-lg bg-brand-chip border border-brand-border px-3 py-2">
            {t("plus.checkoutComingSoon")}
          </p>
        }
      >
        {(url) => (
          <Show
            when={signedIn()}
            fallback={
              <button
                type="button"
                onClick={() => props.onSignIn?.()}
                class="w-full text-center text-sm font-semibold px-4 py-2 rounded-lg bg-brand-primary text-white hover:opacity-90 transition-opacity duration-fast"
              >
                {t("plus.signInFirst")}
              </button>
            }
          >
          <a
            href={url()}
            target="_blank"
            rel="noopener noreferrer"
            class="block w-full text-center text-sm font-semibold px-4 py-2 rounded-lg bg-brand-primary text-white hover:opacity-90 transition-opacity duration-fast"
          >
            {t("plus.cta", { price: formatPrice(price().launch, currency(), locale()) })}
          </a>
          </Show>
        )}
      </Show>
    </div>
  );
}
