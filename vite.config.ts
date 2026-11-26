import { defineConfig } from "vite";
import { nitro } from "nitro/vite";
import { solidStart } from "@solidjs/start/config";
import { topicRedirectRules } from "./src/lib/topic-redirects";

// SolidStart v2 configures the framework here instead of app.config.ts, and
// builds through Vite + Nitro rather than vinxi. The node preset produces
// .output/server/index.mjs, which `npm start` runs.
export default defineConfig({
  plugins: [solidStart({ ssr: true }), nitro()],
  // isomorphic-dompurify pulls in jsdom, which is CommonJS and relies on
  // __dirname. Bundling it into an ES module breaks at runtime, so it stays an
  // external require resolved from node_modules.
  ssr: {
    external: ["isomorphic-dompurify", "jsdom"],
  },
  nitro: {
    preset: "node",
    traceDeps: ["isomorphic-dompurify"],
    // Merged topics: their old URLs answer with a 301 to the surviving topic.
    routeRules: topicRedirectRules(),
  },
});
