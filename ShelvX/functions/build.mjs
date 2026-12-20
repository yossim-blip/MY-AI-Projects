// Bundles functions with esbuild so the workspace package @shelvx/shared ships inside dist/.
// Firebase packages stay external and are installed from package.json at deploy time.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  // @shelvx/shared is TypeScript source: inline it instead of leaving it external.
  plugins: [{
    name: "inline-shared",
    setup(b) {
      b.onResolve({ filter: /^@shelvx\/shared$/ }, () => ({ path: fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)) }));
    },
  }],
});
