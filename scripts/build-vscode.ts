// Builds the standalone PulsarScript VS Code extension and bundled Node.js LSP server.
// Run: bun run build:vscode
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "..");
const extRoot = join(repoRoot, "editors", "vscode");
const distDir = join(extRoot, "dist");
const schemasDir = join(extRoot, "schemas");

mkdirSync(distDir, { recursive: true });
mkdirSync(schemasDir, { recursive: true });

// Keep AppManifest JSON Schema and extension icon synced with repo sources.
copyFileSync(
  join(repoRoot, "contracts", "app_manifest.schema.json"),
  join(schemasDir, "app-manifest.schema.json"),
);
copyFileSync(
  join(repoRoot, "site", "pulsar-logo.png"),
  join(extRoot, "icon.png"),
);

// 1. Bundle the LSP server as a standalone CommonJS Node.js module.
const serverBuild = await Bun.build({
  entrypoints: [join(repoRoot, "lsp", "server.ts")],
  outdir: distDir,
  naming: "server.[ext]",
  target: "node",
  format: "cjs",
  minify: false,
});

if (!serverBuild.success) {
  for (const log of serverBuild.logs) console.error(log);
  throw new Error("Failed to bundle editors/vscode/dist/server.js");
}

// 2. Resolve vscode-languageclient/node from editors/vscode/node_modules so tsconfig.json paths don't intercept it.
const req = createRequire(join(extRoot, "package.json"));
let languageClientEntry: string;
try {
  languageClientEntry = req.resolve("vscode-languageclient/node");
} catch {
  throw new Error(
    "Missing editors/vscode dependencies. Run `pnpm --dir editors/vscode install` before `bun run build:vscode`.",
  );
}

const extensionBuild = await Bun.build({
  entrypoints: [join(extRoot, "src", "extension.ts")],
  outdir: distDir,
  naming: "extension.[ext]",
  target: "node",
  format: "cjs",
  external: ["vscode"],
  minify: false,
  plugins: [
    {
      name: "resolve-vscode-languageclient",
      setup(build) {
        build.onResolve({ filter: /^vscode-languageclient\/node$/ }, () => ({
          path: languageClientEntry,
        }));
      },
    },
  ],
});

if (!extensionBuild.success) {
  for (const log of extensionBuild.logs) console.error(log);
  throw new Error("Failed to bundle editors/vscode/dist/extension.js");
}

for (const file of ["extension.js", "server.js"]) {
  const fullPath = join(distDir, file);
  if (!existsSync(fullPath)) {
    throw new Error(`Expected bundle missing: ${fullPath}`);
  }
  const kb = (statSync(fullPath).size / 1024).toFixed(1);
  console.log(`Built editors/vscode/dist/${file} (${kb} KB)`);
}
