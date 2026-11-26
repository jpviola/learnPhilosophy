import { createSignal } from "solid-js";
import { isServer } from "solid-js/web";
// The auth SDK is imported on demand, not at module load. It is ~320 kB, and
// reading the current plan only needs a fetch to /api/me — the SDK is required
// the moment someone actually signs in, which is rare and already interactive.
import { DEFAULT_TIER, type Tier } from "~/lib/billing/tiers";

// Sign-in against Neon's Managed Better Auth, plus the account state the UI
// shows. The vanilla (promise-based) adapter is used because the React one
// brings hooks this app has no use for.
//
// Note what is *not* here: the plan. Entitlement is decided server-side and read
// from /api/me, so nothing in the browser can talk itself into Plus.

export interface Me {
  signedIn: boolean;
  /** The account id, used to attribute a payment back to this user. */
  userId?: string;
  email: string | null;
  tier: Tier;
  subscriptionActive: boolean;
  questions: { used: number; limit: number; remaining: number };
}

const ANONYMOUS: Me = {
  signedIn: false,
  email: null,
  tier: DEFAULT_TIER,
  subscriptionActive: false,
  questions: { used: 0, limit: 0, remaining: 0 },
};

const [me, setMe] = createSignal<Me>(ANONYMOUS);
const [authReady, setAuthReady] = createSignal(false);
export { me, authReady };

async function makeClient(url: string) {
  const [{ createAuthClient }, { BetterAuthVanillaAdapter }] = await Promise.all([
    import("@neondatabase/neon-js/auth"),
    // Pinning the adapter is what makes the client's type concrete: without it
    // `createAuthClient` returns a union of the vanilla, React and Supabase
    // shapes and none of the methods narrow.
    import("@neondatabase/neon-js/auth/vanilla/adapters"),
  ]);
  return createAuthClient(url, { adapter: BetterAuthVanillaAdapter() });
}

let client: Awaited<ReturnType<typeof makeClient>> | null = null;

export function authConfigured(): boolean {
  return Boolean(import.meta.env.VITE_NEON_AUTH_URL);
}

async function auth() {
  if (!client) {
    if (!authConfigured()) throw new Error("VITE_NEON_AUTH_URL is not set — accounts are unavailable.");
    // Through the same-origin proxy (routes/api/auth), never Neon's host
    // directly: the session cookie has to live on this origin for the server
    // to see who is asking.
    client = await makeClient(`${window.location.origin}/api/auth`);
  }
  return client;
}

/** Re-reads the account and plan from the server. Safe to call often. */
export async function refreshMe(): Promise<Me> {
  if (isServer) return ANONYMOUS;
  try {
    const res = await fetch("/api/me", { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Me;
    setMe(data);
    return data;
  } catch (err) {
    console.warn("[auth] could not read the account, treating as anonymous:", err);
    setMe(ANONYMOUS);
    return ANONYMOUS;
  } finally {
    setAuthReady(true);
  }
}

export interface AuthResult {
  ok: boolean;
  /** Provider message, for the form to show as-is. */
  error?: string;
}

function failure(error: unknown): AuthResult {
  if (typeof error === "object" && error) {
    const { message, error: detail, statusText } = error as Record<string, unknown>;
    for (const candidate of [message, detail, statusText]) {
      if (typeof candidate === "string" && candidate) return { ok: false, error: candidate };
    }
    // Leave it to the form's localized generic error rather than "[object Object]".
    return { ok: false };
  }
  return { ok: false, error: String(error) };
}

export async function signUp(email: string, password: string, name: string): Promise<AuthResult> {
  try {
    const result = await (await auth()).signUp.email({ email, password, name: name || email });
    if (result.error) return failure(result.error);
    await refreshMe();
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function signIn(email: string, password: string): Promise<AuthResult> {
  try {
    const result = await (await auth()).signIn.email({ email, password });
    if (result.error) return failure(result.error);
    await refreshMe();
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

/** Redirects to Google and comes back to the page the learner was on. */
export async function signInWithGoogle(): Promise<AuthResult> {
  try {
    const result = await (await auth()).signIn.social({
      provider: "google",
      callbackURL: window.location.href,
    });
    if (result?.error) return failure(result.error);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function signOut(): Promise<void> {
  try {
    await (await auth()).signOut();
  } catch (err) {
    console.warn("[auth] sign out failed:", err);
  }
  await refreshMe();
}
