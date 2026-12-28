# PulsarScript Tooling & Ecosystem Guide

Great language tooling matters as much as syntax. This guide covers installing and using the PulsarScript compilers, runtimes, formatter, linter, manifest validator, debugger, LSP server, VS Code extension, and CI automation.

---

## 1. Prerequisites & Package Management

| Tool | Purpose | Notes |
| --- | --- | --- |
| **Bun** (`1.4.x`) | TypeScript compiler (`compile.ts`), formatter, linter, LSP, REPL, conformance runner, doc/site generator | Install via `bun install --frozen-lockfile` |
| **pnpm** | JS/TS package management (e.g., `editors/vscode`) | Use `pnpm` instead of `npm` |
| **Go** (`1.24+`) | Go VM (`vm/`), `vmrun`, `pulsarc`, WASM compiler | Private module: set `GOPRIVATE=github.com/PulsarDynamics/*` |

To import the Go VM from another Go repository:

```bash
GOPRIVATE=github.com/PulsarDynamics/* go get github.com/PulsarDynamics/pulsarscript/vm@v1.4.0
```

---

## 2. Compilers (`compile.ts` & `pulsarc`)

### 2.1 TypeScript Compiler (`compile.ts`)

```bash
bun run compile -- [options] <input.puls> [output.json]
```

| Flag | Description |
| --- | --- |
| `--check`, `-c` | Parse, link, and run semantic analysis only; emit no bytecode |
| `--emit-sourcemap`, `-s` | Include `lineMap` / `sources` / `fileMap` for accurate error locations |
| `--debug`, `-g` | Include source map **plus** `localNames` for step debuggers |
| `--help`, `-h` | Show usage |

Every compiled file carries a versioned header (`format`, `version: 4`, `compiler`, `sourceHash`). Build tools compare `sourceHash` against the `.puls` source to detect stale bundles.

### 2.2 Self-Hosted Go CLI (`pulsarc`)

Located at `vm/cmd/pulsarc`, it bundles the compiler, runner, formatter, linter, manifest validator, LSP, and REPL in a single Go binary:

```bash
cd vm
go run ./cmd/pulsarc compile -g -s script.puls script.json
go run ./cmd/pulsarc run script.puls
go run ./cmd/pulsarc fmt --check script.puls
go run ./cmd/pulsarc lint --manifest AppManifest.json script.puls
go run ./cmd/pulsarc validate-manifest AppManifest.json
go run ./cmd/pulsarc lsp
go run ./cmd/pulsarc repl
```

Pass `--bundle <path>` to test against an external compiler bytecode bundle instead of the embedded one.

### 2.3 Integration with PulsarOS (`PULSARSCRIPT_COMPILE`)

`fruit build`, `fruit dev`, and `pulsaros-api` (for optional server-side hook compilation) invoke whatever command is set in `PULSARSCRIPT_COMPILE`:

```bash
export PULSARSCRIPT_COMPILE="bun run /path/to/pulsarscript/compile.ts"
```

---

## 3. Runtimes, REPL & Debuggers

### 3.1 Go VM Runner (`vmrun`)

```bash
cd vm && go run ./cmd/vmrun [options] <bytecode.json>
```

| Flag | Default | Description |
| --- | --- | --- |
| `-disasm` | `false` | Print bytecode disassembly and exit |
| `-inspect` | `false` | Run top-level init and list registered handlers |
| `-step` | `false` | Single-step instruction mode |
| `-debug` | `false` | Interactive source-level breakpoint debugger |
| `-sandbox-root <dir>` | `""` | Enable sandboxed `fsRead`/`fsWrite`/`fsList`/`fsExists` |
| `-seed <n>` | `0` | Deterministic PRNG seed (`0` = non-deterministic) |
| `-max-steps <n>` | `10,000,000` | Step budget (`0` = unlimited) |
| `-timeout <dur>` | `10s` | Wall-time budget (`0` = unlimited) |
| `-max-stack <n>` | `1024` | Value stack depth limit |
| `-max-string <bytes>` | `16 MiB` | Max bytes per string |
| `-max-elements <n>` | `1,000,000` | Max elements per array/object |
| `-max-memory <bytes>` | `256 MiB` | Max estimated live VM memory |
| `-max-heap <n>` | `1,000,000` | Max live heap objects |

### 3.2 Interactive REPL

```bash
bun run repl
# or test scripted REPL commands:
bun run test-repl
```

See [`REPL.md`](../REPL.md) for REPL commands and inspection helpers.

### 3.3 WebAssembly VM & Browser Script Studio

```bash
bun run build:wasm   # builds site/pulsarvm.wasm + .br/.gz + site/wasm_exec.js
bun run gen:site     # regenerates docs, schemas, llms.txt, and site/pulsar-runtime.js
bun run site         # serves the docs portal and Script Studio locally
```

The browser Script Studio runs the real Go VM compiled to WebAssembly with an in-memory mock host (`fs.*`, `kv.*`, events) and interactive breakpoints.

### 3.4 Bytecode Decompilation (`.puls.decomp`) & Live API Debugging

On `pulsaros-api`, installed PulsarScript apps support:
1. `POST /v1/apps/{appId}/debug/decompile` — Generates `<script>.puls.decomp` with function addresses and `OpReturn` offsets (`retIPs`), optionally saving to `Decompiled/<appId>/<version>/<script>.puls.decomp` when `saveToFiles: true`.
2. `POST /v1/apps/{appId}/debug/sessions` — Opens an ephemeral interactive debugger with line/function/IP breakpoints and live paused mutation (`setLocal`, `setGlobal`, `setReturnValue`).
3. `/v1/apps/{appId}/hooks` — Registers per-user `before`, `after`, or `replace` hooks (unlocked strictly after decompiling the installed bytecode hash).

---

## 4. Formatter (`bun run fmt`)

Formats `.puls` files into one canonical AST style:

```bash
bun run fmt -- --write scripts/*.puls   # rewrite files in place
bun run fmt -- --check scripts/*.puls   # exit 1 if unformatted (CI gate)
cat script.puls | bun run fmt -- --stdin
```

---

## 5. Linter (`bun run lint`)

Runs static analysis, deprecation checks, and `AppManifest.json` capability validation:

```bash
bun run lint -- scripts/main.puls
bun run lint -- --manifest AppManifest.json --max-warnings 0 scripts/main.puls
bun run lint -- --json scripts/main.puls
```

| Rule | Meaning |
| --- | --- |
| `syntax-error` | Lexical or parse failure |
| `no-unused-vars` | Declared variable/parameter is never read (prefix with `_` to silence) |
| `no-shadow` | Inner declaration shadows an outer binding |
| `unreachable-code` | Statements after `return`, `break`, or `continue` |
| `deprecated-function` | Calls a function decorated with `@deprecated` |
| `deprecated-host-call` | Calls a `hostapi.json` entry marked `"deprecated"` |
| `wrong-arity` | Incorrect argument count for user or built-in/host call |
| `no-unknown-host-call` | Calls a function missing from `vm/hostapi.json` |
| `missing-capability` | Calls a capability-gated host API not listed in `AppManifest.json` `permissions.scopes` |

---

## 6. Manifest Validation & App Packaging

Apps declare scripts and permissions in `AppManifest.json` validated against `contracts/app_manifest.schema.json`:

```bash
cd vm && go run ./cmd/pulsarc validate-manifest path/to/AppManifest.json
```

In `pulsaros-api`, `fruit build` and `appbundle package` compile stale scripts, validate declared vs. registered handlers, and pack `.pulsar` archives.

---

## 7. LSP & IDE Integrations

### 7.1 VS Code Extension (`editors/vscode`)

Features:
- Live syntax, semantic, deprecation, and `AppManifest.json` capability diagnostics
- Quick Fixes (`CodeAction`) to add missing capability scopes to `AppManifest.json` or prefix unused variables with `_`
- Completions, hover docs, signature help, document symbols, and cross-file Go to Definition for all 100 `hostapi.json` functions and `"pulsar:decorators"`
- Canonical AST formatting and built-in snippets (`handler`, `on`, `reg`, `impdec`, `imp`, `fn`, `efn`, `forof`, `tryc`, `cdec`)

Build and install the `.vsix` locally:

```bash
pnpm --dir editors/vscode install
bun run build:vscode
pnpm --dir editors/vscode run package
code --install-extension editors/vscode/pulsarscript-1.3.0.vsix
```

Settings:
- `pulsarscript.manifestPath` — Explicit path to `AppManifest.json` (auto-discovered when omitted).
- `pulsarscript.serverCommand` — Custom LSP command array (leave empty `[]` to use the bundled Node.js server).

### 7.2 Other Editors (Neovim, Helix, Zed, Emacs)

Start the language server over stdio with either:

```bash
bun run lsp
# or standalone Go binary:
pulsarc lsp
```

Configure your editor's LSP client to attach to filetype `pulsarscript` (`.puls`, `.poo`) using either command.

---

## 8. Quality, Fuzzing & Release Automation

```bash
# TypeScript checks
bun run typecheck
bun test
bun run conformance -- --require-vm --require-wasm
bun run fuzz:compiler -- --iterations 5000

# Go VM checks
cd vm
gofmt -l .
go vet ./...
GOOS=js GOARCH=wasm go vet ./cmd/vmwasm
go test -race ./...
go test -fuzz=FuzzLoadModuleAndRun -fuzztime=5s .

# Regenerate docs & site assets
bun run gen:hostapi   # refreshes SPEC.md §8 from vm/hostapi.json
bun run gen:site      # refreshes site/docs-data.js, schemas, llms.txt, and HTML
```

CI workflows (`.github/workflows/`):
- `ci.yml` — Runs PR typecheck, tests, conformance, and Go vet/tests.
- `nightly.yml` — Runs extended compiler & Go VM fuzzing plus benchmarks.
- `wasm-release.yml` — Automatically tags `wasm/vX.Y.Z` and attaches pre-built WASM assets on `main`.
