import { createSignal, Show } from "solid-js";
import clsx from "clsx";
import { useI18n } from "~/i18n";
import { me, signIn, signUp, signInWithGoogle, signOut, authConfigured } from "~/lib/auth";

// Sign-in lives inside the chat bar, like the plan panel: an account is
// something you need in order to buy Plus, not a wall in front of the tutor.
// Anonymous visitors keep working on the free plan.

type Mode = "signIn" | "signUp";

export function AuthPanel(props: { onClose: () => void; onSignedIn?: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = createSignal<Mode>("signIn");
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [name, setName] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    if (busy()) return;
    setBusy(true);
    setError(null);

    const result =
      mode() === "signUp"
        ? await signUp(email().trim(), password(), name().trim())
        : await signIn(email().trim(), password());

    setBusy(false);
    if (result.ok) {
      props.onSignedIn?.();
      props.onClose();
    } else {
      setError(result.error ?? t("auth.genericError"));
    }
  }

  async function google() {
    setBusy(true);
    setError(null);
    const result = await signInWithGoogle();
    if (!result.ok) {
      setBusy(false);
      setError(result.error ?? t("auth.genericError"));
    }
    // On success the browser is navigating to Google; leave the panel as is.
  }

  const inputClass = clsx(
    "w-full rounded-lg px-3 py-2 text-sm",
    "bg-brand-bg border border-brand-border text-brand-text placeholder:text-brand-muted",
    "focus:outline-none focus:ring-2 focus:ring-brand-primary/40 focus:border-brand-primary"
  );

  return (
    <div
      class="rounded-xl border border-brand-border bg-brand-surface p-4 shadow-card"
      role="region"
      aria-label={t("auth.title")}
    >
      <div class="flex items-start justify-between gap-3 mb-3">
        <p class="text-sm font-semibold text-brand-text">
          {me().signedIn ? t("auth.account") : t("auth.title")}
        </p>
        <button
          type="button"
          onClick={props.onClose}
          aria-label={t("plus.close")}
          class="text-brand-muted hover:text-brand-text text-lg leading-none px-1"
        >
          ×
        </button>
      </div>

      <Show
        when={authConfigured()}
        fallback={
          <p class="text-xs text-brand-muted rounded-lg bg-brand-chip border border-brand-border px-3 py-2">
            {t("auth.notConfigured")}
          </p>
        }
      >
        <Show
          when={!me().signedIn}
          fallback={
            <div class="space-y-3">
              <p class="text-xs text-brand-muted">
                {t("auth.signedInAs", { email: me().email ?? "" })}
              </p>
              <button
                type="button"
                onClick={() => signOut()}
                class="w-full text-sm px-3 py-2 rounded-lg border border-brand-border text-brand-muted hover:text-brand-text transition-colors duration-fast"
              >
                {t("auth.signOut")}
              </button>
            </div>
          }
        >
          <form onSubmit={submit} class="space-y-2">
            <Show when={mode() === "signUp"}>
              <input
                type="text"
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
                placeholder={t("auth.namePlaceholder")}
                autocomplete="name"
                class={inputClass}
              />
            </Show>
            <input
              type="email"
              required
              value={email()}
              onInput={(e) => setEmail(e.currentTarget.value)}
              placeholder={t("auth.emailPlaceholder")}
              autocomplete="email"
              class={inputClass}
            />
            <input
              type="password"
              required
              minLength={8}
              value={password()}
              onInput={(e) => setPassword(e.currentTarget.value)}
              placeholder={t("auth.passwordPlaceholder")}
              autocomplete={mode() === "signUp" ? "new-password" : "current-password"}
              class={inputClass}
            />

            <Show when={error()}>
              <p class="text-xs text-red-600" role="alert">
                {error()}
              </p>
            </Show>

            <button
              type="submit"
              disabled={busy()}
              class={clsx(
                "w-full text-sm font-semibold px-4 py-2 rounded-lg transition-opacity duration-fast",
                busy()
                  ? "bg-brand-chip text-brand-muted cursor-not-allowed"
                  : "bg-brand-primary text-white hover:opacity-90"
              )}
            >
              {busy()
                ? t("auth.working")
                : mode() === "signUp"
                  ? t("auth.signUpCta")
                  : t("auth.signInCta")}
            </button>
          </form>

          <div class="flex items-center gap-2 my-3">
            <span class="flex-1 h-px bg-brand-border" />
            <span class="text-[11px] text-brand-muted">{t("auth.or")}</span>
            <span class="flex-1 h-px bg-brand-border" />
          </div>

          <button
            type="button"
            onClick={google}
            disabled={busy()}
            class="w-full text-sm px-4 py-2 rounded-lg border border-brand-border text-brand-text hover:bg-brand-chip transition-colors duration-fast"
          >
            {t("auth.google")}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode(mode() === "signUp" ? "signIn" : "signUp");
              setError(null);
            }}
            class="w-full text-[11px] text-brand-muted hover:text-brand-text mt-3"
          >
            {mode() === "signUp" ? t("auth.haveAccount") : t("auth.noAccount")}
          </button>
        </Show>
      </Show>
    </div>
  );
}
