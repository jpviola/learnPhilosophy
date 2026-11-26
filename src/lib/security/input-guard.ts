import { isTier } from "~/lib/billing/tiers";
import {
  LEARNER_LEVELS,
  TUTOR_MODES,
  type AskPayload,
  type ChatMessage,
} from "~/lib/agent/types";

// ── Limits ───────────────────────────────────────────────────
// The prompt's grounding context is resolved server-side from `slug`, so the
// only client-supplied free text left to bound is the question, the history,
// and the learner's own summary of what they've studied.
export const LIMITS = {
  question: 2000,
  slug: 128,
  history: 6,
  historyMessage: 4000,
  learnerContext: 2000,
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

// The client only ever needs to send the turns the tutor will actually read
// (see MAX_HISTORY); anything beyond this is a payload-inflation attempt.
const MAX_HISTORY_ENTRIES = 40;

export interface GuardResult {
  ok: boolean;
  status: number;
  error?: string;
}

/** Validates and clamps an incoming request. Mutates nothing; returns a verdict. */
export function guardRequest(body: unknown): GuardResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, status: 400, error: "Invalid request body" };
  }
  const req = body as Partial<AskPayload>;

  if (typeof req.question !== "string" || !req.question.trim()) {
    return { ok: false, status: 400, error: "question is required" };
  }
  if (req.question.length > LIMITS.question) {
    return {
      ok: false,
      status: 413,
      error: `question too long (max ${LIMITS.question} characters)`,
    };
  }
  if (
    req.slug !== undefined &&
    (typeof req.slug !== "string" ||
      req.slug.length > LIMITS.slug ||
      !SLUG_RE.test(req.slug))
  ) {
    return { ok: false, status: 400, error: "invalid slug" };
  }
  if (req.history !== undefined) {
    if (!Array.isArray(req.history) || !req.history.every(isValidMessage)) {
      return { ok: false, status: 400, error: "history is malformed" };
    }
    if (req.history.length > MAX_HISTORY_ENTRIES) {
      return { ok: false, status: 413, error: "history too long" };
    }
    if (req.history.some((m) => m.content.length > LIMITS.historyMessage)) {
      return { ok: false, status: 413, error: "history message too long" };
    }
  }
  if (req.level && !LEARNER_LEVELS.includes(req.level)) {
    return { ok: false, status: 400, error: "invalid level" };
  }
  if (req.mode && !TUTOR_MODES.includes(req.mode)) {
    return { ok: false, status: 400, error: "invalid mode" };
  }
  if (req.learnerContext && req.learnerContext.length > LIMITS.learnerContext) {
    return { ok: false, status: 413, error: "learnerContext too large" };
  }
  if (req.tools !== undefined && typeof req.tools !== "boolean") {
    return { ok: false, status: 400, error: "tools must be a boolean" };
  }
  if (req.tier !== undefined && !isTier(req.tier)) {
    return { ok: false, status: 400, error: "invalid tier" };
  }
  return { ok: true, status: 200 };
}

function isValidMessage(m: unknown): m is ChatMessage {
  return (
    typeof m === "object" &&
    m !== null &&
    ((m as ChatMessage).role === "user" ||
      (m as ChatMessage).role === "assistant") &&
    typeof (m as ChatMessage).content === "string"
  );
}

// ── In-memory rate limiting ──────────────────────────────────
// Sliding window per client key. Note: process-local — adequate for a single
// node, but a serverless/multi-instance deployment needs a shared store (KV/Redis).

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;
const hits = new Map<string, number[]>();
// Keys are only replaced when the same client returns, so a stream of distinct
// keys would grow the map without bound. Once it is full, expired windows are
// swept; if a flood left none expired, the least recently seen keys go. The map
// is kept in recency order (a hit re-inserts its key) so that is the front.
export const MAX_TRACKED_KEYS = 10_000;

let lastSweep = 0;

function sweepExpired(now: number): void {
  // At most once per second: under a flood of fresh keys a sweep per request
  // would turn every request into a full scan.
  if (now - lastSweep < 1000) return;
  lastSweep = now;
  for (const [key, times] of hits) {
    if (times.length === 0 || now - times[times.length - 1] >= WINDOW_MS) hits.delete(key);
  }
}

function makeRoom(now: number): void {
  sweepExpired(now);
  for (const oldest of hits.keys()) {
    if (hits.size < MAX_TRACKED_KEYS) break;
    hits.delete(oldest);
  }
}

/** Test seam. */
export function trackedKeyCount(): number {
  return hits.size;
}

export function rateLimit(key: string): { ok: boolean; retryAfter?: number } {
  const now = Date.now();
  if (hits.size >= MAX_TRACKED_KEYS && !hits.has(key)) makeRoom(now);
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  hits.delete(key);

  if (recent.length >= MAX_REQUESTS) {
    const retryAfter = Math.ceil((WINDOW_MS - (now - recent[0])) / 1000);
    hits.set(key, recent);
    return { ok: false, retryAfter };
  }
  recent.push(now);
  hits.set(key, recent);
  return { ok: true };
}

/**
 * How many reverse proxies in front of the server append to X-Forwarded-For
 * (`TRUSTED_PROXY_HOPS`). 0 — the default — trusts no forwarding header, since
 * without a proxy the client wrote all of them.
 */
export function trustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return 0;
  return Number(raw);
}

/**
 * The client's address. Proxies append to X-Forwarded-For, so everything left
 * of what the trusted ones added is client-written; the entry `hops` from the
 * right is the first one a trusted proxy vouches for.
 */
export function clientKey(
  request: Request,
  socketAddress?: string,
  hops: number = trustedProxyHops()
): string {
  if (hops > 0) {
    const entries = (request.headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (entries.length > 0) return entries[Math.max(0, entries.length - hops)];
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return socketAddress || "anonymous";
}
