import { neon } from "@neondatabase/serverless";

// Server-only Postgres access over HTTP, which suits a serverless deployment:
// no pool to keep warm, no connection to leak. Every query in the app goes
// through `sql`, so there is one place to look when something needs auditing.

let client: ReturnType<typeof neon> | null = null;

export function databaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * The query function. Throws if the database isn't configured — callers that
 * must keep working without one (the tutor, when nobody has signed in) should
 * check `databaseConfigured()` first rather than catching.
 */
export function sql(): ReturnType<typeof neon> {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is not set — accounts and plans are unavailable.");
    }
    client = neon(url);
  }
  return client;
}
