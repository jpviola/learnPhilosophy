import { Title, Meta, Link } from "@solidjs/meta";
import { Show } from "solid-js";
import { useI18n } from "~/i18n";

// Per-page metadata, rendered during SSR so crawlers and link previews see it.
// Before this, every one of the 57 topic pages shipped the same title and
// description, and the real title was only set client-side.

interface SeoProps {
  /** Page title, without the site suffix. */
  title: string;
  description: string;
  /** Path of this page, e.g. "/topic/kant". Used for the canonical URL. */
  path: string;
  /** Keep this page out of search results (404s, and anything not real content). */
  noindex?: boolean;
}

const SITE_NAME = "LearnPhilosophy";

/** Absolute canonical URL when a public origin is configured, else a path. */
function canonical(path: string): string {
  const origin = import.meta.env.VITE_SITE_URL;
  return origin ? `${String(origin).replace(/\/$/, "")}${path}` : path;
}

export function Seo(props: SeoProps) {
  const { locale } = useI18n();
  // Don't append the site name to a title that already carries it.
  const fullTitle = () =>
    props.title.includes(SITE_NAME) ? props.title : `${props.title} — ${SITE_NAME}`;

  return (
    <>
      <Title>{fullTitle()}</Title>
      <Meta name="description" content={props.description} />
      <Show when={props.noindex} fallback={<Link rel="canonical" href={canonical(props.path)} />}>
        <Meta name="robots" content="noindex" />
      </Show>

      <Meta property="og:type" content="website" />
      <Meta property="og:site_name" content={SITE_NAME} />
      <Meta property="og:title" content={fullTitle()} />
      <Meta property="og:description" content={props.description} />
      <Meta property="og:locale" content={locale()} />
      <Show when={import.meta.env.VITE_SITE_URL}>
        <Meta property="og:url" content={canonical(props.path)} />
      </Show>

      <Meta name="twitter:card" content="summary" />
      <Meta name="twitter:title" content={fullTitle()} />
      <Meta name="twitter:description" content={props.description} />
    </>
  );
}
