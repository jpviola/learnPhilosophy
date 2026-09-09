import type { APIEvent } from "@solidjs/start/server";
import { ALL_TOPICS } from "~/lib/topics";

// Generated from the topic library rather than checked in, so it can never fall
// behind the corpus. The origin comes from the request when VITE_SITE_URL isn't
// set, which keeps preview deployments correct too.

function origin(request: Request): string {
  const configured = process.env.VITE_SITE_URL;
  if (configured) return configured.replace(/\/$/, "");
  return new URL(request.url).origin;
}

function urlEntry(loc: string, priority: string): string {
  return `  <url>\n    <loc>${loc}</loc>\n    <priority>${priority}</priority>\n  </url>`;
}

export function GET(event: APIEvent) {
  const base = origin(event.request);
  const entries = [
    urlEntry(`${base}/`, "1.0"),
    ...ALL_TOPICS.map((topic) => urlEntry(`${base}/topic/${topic.slug}`, "0.8")),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join(
    "\n"
  )}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
