import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const here = import.meta.dirname;
const outDir = resolve(here, "gradio_midilane/static");

// Bundles the browser side (MidiLane from ../src and its dependencies) into the Python package.
export default defineConfig({
  root: here,
  publicDir: false,
  resolve: { alias: { midilane: resolve(here, "../src/index.ts") } },
  build: {
    outDir,
    emptyOutDir: true,
    lib: { entry: resolve(here, "frontend/main.ts"), formats: ["es"], fileName: () => "index.js" },
    rolldownOptions: { output: { minify: true } },
  },
  plugins: [{ name: "notices", closeBundle: () => copyFileSync(resolve(here, "../THIRD-PARTY-NOTICES.txt"), resolve(outDir, "THIRD-PARTY-NOTICES.txt")) }],
});
