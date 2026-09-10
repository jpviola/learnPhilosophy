/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public origin of the deployed site, e.g. https://learnphilosophy.app.
   *  Used for canonical + og:url and the sitemap. Optional in dev. */
  readonly VITE_SITE_URL?: string;
  /** Checkout links for the Plus plan, per currency. Unset = no checkout yet. */
  readonly VITE_CHECKOUT_URL_ARS?: string;
  readonly VITE_CHECKOUT_URL_USD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
