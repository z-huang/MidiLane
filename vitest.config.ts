import { defineConfig } from "vitest/config";

// Unit tests (npm test). Node environment by default; DOM tests opt in per file with
// `// @vitest-environment happy-dom`. Canvas 2D isn't available there: test logic, not pixels.
export default defineConfig({
  // gradio-component/frontend imports the library by name: test the source, not dist/
  resolve: { alias: { midilane: new URL("./src/index.ts", import.meta.url).pathname } },
  test: {
    include: ["test/**/*.test.{ts,mjs}"],
    environment: "node",
  },
});
