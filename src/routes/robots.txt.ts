import type { APIEvent } from "@solidjs/start/server";

// Crawlers may read the content; the API routes are not useful to them and each
// crawl of /api/ask would cost a model call.

export function GET(event: APIEvent) {
  const configured = process.env.VITE_SITE_URL;
  const base = configured ? configured.replace(/\/$/, "") : new URL(event.request.url).origin;

  const body = ["User-agent: *", "Allow: /", "Disallow: /api/", "", `Sitemap: ${base}/sitemap.xml`, ""].join(
    "\n"
  );

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
