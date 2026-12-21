import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

/** The package version, written into the pages' install snippets (%MIDILANE_VERSION%, e.g. the CDN URL). */
const version: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")).version;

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
  plugins: [{ name: "midilane-version", transformIndexHtml: (html) => html.replaceAll("%MIDILANE_VERSION%", version) }],
});
