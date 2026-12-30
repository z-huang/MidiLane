import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** The package version, written into the pages' install snippets (%MIDILANE_VERSION%, e.g. the CDN URL). */
const version: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")).version;

/** Cloudflare Web Analytics for midilane.tzuhung.com (no cookies). Only in the built site, so `npm run dev` isn't
 *  counted. The token is public: it only says which site a page view belongs to. */
const analytics: Plugin = {
  name: "midilane-analytics",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: () => [
      {
        tag: "script",
        attrs: {
          type: "module",
          src: "https://static.cloudflareinsights.com/beacon.min.js",
          "data-cf-beacon": JSON.stringify({ token: "87dcb20ca27044a5ba8e782794a319ea" }),
        },
        injectTo: "body",
      },
    ],
  },
};

export default defineConfig({
  root: "demo",
  base: "./",
  publicDir: "public",
  build: {
    outDir: "../dist-demo",
    emptyOutDir: true,
    // two pages: the examples and the options playground
    rollupOptions: { input: { main: resolve(import.meta.dirname, "demo/index.html"), playground: resolve(import.meta.dirname, "demo/playground.html") } },
  },
  server: { port: 5173 },
  plugins: [{ name: "midilane-version", transformIndexHtml: (html) => html.replaceAll("%MIDILANE_VERSION%", version) }, analytics],
});
