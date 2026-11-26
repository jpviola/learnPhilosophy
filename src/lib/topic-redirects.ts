// Topics that were merged into another one. Their old URLs keep working
// (bookmarks, external links, search engines) through permanent redirects to
// the topic that absorbed them. Add an entry whenever a topic is merged away.
//
// Kept free of app imports: vite.config.ts reads it to build Nitro route rules.

export const TOPIC_REDIRECTS: Record<string, string> = {
  "la-logica": "logica",
  "ciencia-de-la-logica": "logica",
  "la-logica-como-ciencia": "logica",
  "arte-de-la-logica": "logica",
  "la-logica-como-arte": "logica",
  "santo-tomas-de-aquino": "tomas-de-aquino",
  "el-sistema-de-santo-tomas-de-aquino": "tomas-de-aquino",
  "la-personalidad-de-santo-tomas-de-aquino": "tomas-de-aquino",
  "el-concepto-de-la-filosofia": "concepto-de-la-filosofia",
  "falacias-general": "falacia-logica",
};

/** Nitro route rules: a 301 from each old topic URL to its replacement. */
export function topicRedirectRules(): Record<string, { redirect: { to: string; status: number } }> {
  return Object.fromEntries(
    Object.entries(TOPIC_REDIRECTS).map(([from, to]) => [
      `/topic/${from}`,
      { redirect: { to: `/topic/${to}`, status: 301 } },
    ])
  );
}
