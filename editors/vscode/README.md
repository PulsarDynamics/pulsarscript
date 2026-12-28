# PulsarScript VS Code Extension

Language Server extension for **PulsarScript v1.3** (`.puls` / `.poo`) and PulsarOS `AppManifest.json` bundles—powered by a bundled standalone Node.js LSP server (`dist/server.js`) with zero external runtime prerequisites.

## Features

- **Live Diagnostics**: Syntax, semantic, unreachable code, unused bindings, variable shadowing, deprecated `@deprecated` / `hostapi.json` calls, unknown host calls, and `AppManifest.json` capability scope checks.
- **Quick Fixes (`CodeAction`)**:
  - One-click **Add capability to `AppManifest.json`** when calling `fsRead`, `fsWrite`, `kvGet`, `ipcSend`, etc. without its scope declared.
  - One-click **Prefix unused variable with `_`** for `no-unused-vars`.
- **Completions & Hover**: All **100 typed functions** from `vm/hostapi.json` (80 pure core + 20 capability-gated host APIs), keywords, built-in decorators (`@handler`, `@on`, `@deprecated`), `"pulsar:decorators"` imports and 13 exports, and in-scope symbols.
- **Signature Help & Go to Definition**: Parameter hints inside calls, document symbols outline, same-file definitions, and cross-file `import { ... } from "./..."` navigation.
- **Canonical Formatting**: Format `.puls` files using PulsarScript's AST formatter (`bun run fmt`).
- **Snippets & `AppManifest.json` Schema**: Built-in snippets (`handler`, `on`, `reg`, `impdec`, `imp`, `fn`, `efn`, `forof`, `tryc`, `cdec`) plus full JSON Schema validation for `AppManifest.json`.

## Settings & Commands

- `pulsarscript.manifestPath` — Optional explicit path to `AppManifest.json` for capability linting and Quick Fixes.
- `pulsarscript.serverCommand` — Optional custom command override (leave empty `[]` to run the bundled Node.js LSP server).
- **Commands**:
  - `PulsarScript: Restart Language Server` (`pulsarscript.restartServer`)
  - `PulsarScript: Show Language Server Output` (`pulsarscript.showOutput`)

## Build & Package (`.vsix`)

From the repository root:

```bash
pnpm --dir editors/vscode install
bun run build:vscode
pnpm --dir editors/vscode run package
```

Install the generated `.vsix` in VS Code via **Extensions → `...` → Install from VSIX...** or `code --install-extension editors/vscode/pulsarscript-1.3.0.vsix`.
