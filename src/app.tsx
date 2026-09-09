import { Router, useLocation } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { MetaProvider } from "@solidjs/meta";
import { Show, Suspense } from "solid-js";
import { Header } from "~/components/Header";
import { Footer } from "~/components/Footer";
import { GlobalChatBar } from "~/components/GlobalChatBar";
import { I18nProvider, useI18n } from "~/i18n";
import "~/styles/app.css";

function Layout(props: { children: any }) {
  const location = useLocation();
  const { t } = useI18n();
  const isHome = () => location.pathname === "/";

  return (
    <>
      <a
        href="#main-content"
        class="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-emerald-500 focus:text-white focus:rounded-full focus:text-sm focus:font-semibold"
      >
        {t("a11y.skipToContent")}
      </a>

      <div class="min-h-screen flex flex-col" classList={{ "bg-brand-bg": !isHome() }}>
        <Header />

        <Suspense
          fallback={
            <div class="flex items-center justify-center min-h-screen bg-neutral-950">
              <div class="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          {/* The skip link targets the content, not the wrapper that holds the
              header — otherwise "skip to content" skips nothing. */}
          <div id="main-content" classList={{ "flex-1": !isHome() }}>
            {props.children}
          </div>
        </Suspense>

        <Show when={!isHome()}>
          <Footer />
        </Show>

        <GlobalChatBar />
      </div>
    </>
  );
}

export default function App() {
  return (
    <MetaProvider>
      <I18nProvider>
        <Router root={(props) => <Layout>{props.children}</Layout>}>
          <FileRoutes />
        </Router>
      </I18nProvider>
    </MetaProvider>
  );
}
