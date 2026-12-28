# Release Notes & Migration Guide

This document tracks PulsarScript releases, bytecode/host-API compatibility guarantees, breaking changes, deprecations, and upgrade playbooks for script authors and Go VM embedders.

---

## 1. Versioning & Compatibility Policy

- **Language & Go VM tags:** Go embedders pin `github.com/PulsarDynamics/pulsarscript/vm` using **`vm/vX.Y.Z`** tags.
- **WASM tags:** Browser runtime releases use **`wasm/vX.Y.Z`** tags produced by `.github/workflows/wasm-release.yml`.
- **Bytecode compatibility (N / N−1):** The Go VM guarantees loading of at least the current bytecode version (**N**) and previous version (**N−1**). Currently, Bytecode v4 VM loads versions **0 through 4** and rejects unknown/future versions with an explicit error.
- **Host API deprecations:** Entries in `vm/hostapi.json` may carry `"deprecated": "<note>"`. `SemanticAnalyzer` and the linter emit compile warnings for at least one minor release before removal.

---

## 2. Release History

### v1.4.1 (`vm/v1.4.1` / `wasm/v1.4.1`)

**Bytecode Disassembler & `.puls.decomp` Polish (`vm/disasm.go`):**
- **Exact function bounds & nested attribution:** Uses the compiler's pre-function skip `OpJump` to compute `EndAddress` and resolves the innermost enclosing function in `fnIdxAt`, eliminating leaked inter-function `goto`s and separating trailing top-level code (`registerHandler(...)`, `halt;`) into a dedicated `// @main` section.
- **Consistent parameter naming:** Unnamed parameter slots (including variadic rest slots) render as `arg0`, `arg1`, ... consistently across function headers, comments, and bodies when `localNames` is absent.
- **Cleaner control flow & expressions:** Adds `Lxxxx:` jump-target labels, suppresses no-op `JUMP 0` fallthrough `goto`s, simplifies `!!` double negations and flips comparisons on `JUMP_IF_FALSE` (`!(a >= b)` → `a < b`), unwraps redundant outer parens, and uses dot notation on `INDEX_SET 1`.
- **Noise reduction:** Suppresses redundant pure `POP` statements (`SET_LOCAL; GET_LOCAL; POP`) and marks unreachable compiler-emitted trailing `CONST nil; RETURN` sequences as `// (unreachable implicit return)`.

**Version Sync:**
- Bumped `package.json`, `compiler/codegen.puls`, `vm/pulsarc` embedded compiler bundle, `vm/cmd/vmwasm`, `editors/vscode/package.json`, and rebuilt `site/pulsarvm.wasm` (`.br`, `.gz`), docs site payload, and Typst PDFs to `1.4.1`.

### v1.4 (`vm/v1.4.0` / `wasm/v1.4.0`)

**Go VM & WASM (`github.com/PulsarDynamics/pulsarscript/vm`, `pulsarvm.wasm`):**
- `HostAPIJSON() string` — exposes embedded `vm/hostapi.json` directly to Go callers.
- **Self-hosted `pulsarc` Go CLI (`vm/cmd/pulsarc`, `vm/pulsarc`):** standalone compiler, runner, formatter, linter, manifest validator, LSP, and REPL backed by the embedded compiler bundle.
- **Structured disassembly & `.puls.decomp` (`vm/disasm.go`):**
  - `DisassembleStructured(mod Module) Disassembly` (constants, sorted functions with `EndAddress` and `RetIPs`, annotated instructions, and text listing).
  - `FormatDecomp(meta DecompMeta, d Disassembly) string` emitting `@format pulsarscript-decomp/1`.
- **Runtime function hooks (`vm/hooks.go`):**
  - `AddHook(FunctionHook)`, `RemoveHook(id)`, `ClearHooks()`, `Hooks()`.
  - Supports `HookBefore`, `HookAfter` (with optional `ReturnIP` targeting), and `HookReplace` (with re-entrancy-guarded `orig(...)` callable).
  - Accepts declarative `ReturnValue` overrides or compiled `HookModule` bytecode; executes inside shared step, time, memory, heap, and call-depth budgets with zero hot-path overhead when unhooked.
  - `TopOfStack() (Value, bool)` helper for reading handler results.
- **Debugger extensions (`vm/debugger.go`):**
  - `AddIPBreakpoint` / `RemoveIPBreakpoint` / `IPBreakpoints`.
  - `AddFunctionBreakpoint(name, onReturn)` / `RemoveFunctionBreakpoint` / `FunctionBreakpoints`.
  - Live paused-state mutation: `SetLocal(frameIdx, name, val)`, `SetGlobal(name, val)`, `SetReturnValue(val)` (valid when paused on `OpReturn`).
- **WASM `1.4.0`:** rebuilt `pulsarvm.wasm` runtime exposing version `1.4.0` in lockstep with `vm/v1.4.0`.

**Docs & PDFs:**
- Added the five core documentation manuals (`language-reference.md`, `getting-started.md`, `standard-library.md`, `tooling-and-ecosystem.md`, `release-notes-and-migration.md`), `docs/README.md`, and compiled Typst PDFs under `docs/pdf/` (including the combined `pulsarscript-handbook.pdf`).

### v1.3 (`wasm/v1.3.0`)

**Language & Compiler:**
- Bytecode **v4**: adds `CALL_APPLY` (opcode `52`) and `FunctionEntry.variadic` for rest parameters (`...args`).
- Function decorators (`@handler`, `@on`, `@deprecated`, custom decorators) and virtual standard decorator library `"pulsar:decorators"` (13 exports).
- `callApply(fn, args)` and `applyDecorator(decorator, target, ctx)` core built-ins.
- VS Code extension updated to `1.3.0` with decorator completions, snippets, and Quick Fixes.

**Docs & Site:**
- Added static pre-rendered docs, `llms.txt` / `llms-full.txt`, and security/error/AI guides.

### v1.2 (`vm/v1.2.0` / `wasm/v1.2.0`)

- Bytecode **v3**: `CLOSURE`, `GET_UPVALUE`, `SET_UPVALUE`, `CLOSE_UPVALUE`, `upvalues`, `selfSlot`, multi-file `sources`/`fileMap`.
- First-class closures and function expressions with Lua-style upvalues.
- Build-time `import` / `export` module linking (`Linker.ts`).
- Template literals `` `hi ${name}` ``, string escapes (`\n`, `\t`, `\r`, `\\`, `\"`, `\u{...}`), block comments `/* ... */`, ternary `?:`, hex `0x...` and scientific `1e3` literals.
- Conchon–Filliâtre copy-on-write persistent collections preserving D15 value semantics.
- Memory/heap/string/collection caps (`MemoryLimitError`), `RPCVMConfig`, `ServiceVMConfig`.
- Async host call suspension (`ErrSuspended`, `PendingHostCall`, `ResumeAsync`, `ContinueWithBudget`).
- Source-level `Debugger`, formatter (`fmt.ts`), linter (`lint.ts`), stdio LSP (`lsp/server.ts`), Go WASM VM (`cmd/vmwasm`), and Browser Script Studio.

### v0.4 – v0.5 (`vm/v0.4.0`, `vm/v0.5.0`)

- Bytecode **v2**: `INDEX_GET`, `INDEX_SET`, `MOD`, `FUNC`, `CALL_VALUE`, `ITER_ITEMS`.
- Resolved defects D1–D19 (`SPEC.md` §12), including:
  - Unified `vm/hostapi.json` registry (D3, D5).
  - Default step/time budgets (D10).
  - Unified `script.handlers` manifest shape (D12).
  - Accurate `lineMap` across all expressions (D18) and clean `return` unwinding inside `try` (D19).

---

## 3. Breaking Changes & Deprecations

| Item | Change / Status | Introduced | Replacement / Action |
| --- | --- | --- | --- |
| `.poo` file extension | Deprecated (still compiles with warning) | v0.4 | Rename scripts to `.puls` |
| `.app` package extension | Legacy (still read) | v0.4 | Package apps as `.pulsar` |
| `manifest.script.exports` / `services` | Deprecated (accepted with warning) | v0.4 (D12) | Use `script.handlers: [{name, mode}]` |
| `loadModule()` | **Removed** | v0.3 (D8) | Use static `import { ... } from "./file.puls";` |
| Undeclared assignment (`x = 1`) | **Breaking** (now compile error) | v0.3 (D3) | Declare with `var x = 1;` or `const x = 1;` |
| Unknown function names | **Breaking** (now compile error) | v0.3 (D3) | Fix typo or add to `vm/hostapi.json` |
| Arithmetic on non-numbers | **Breaking** (runtime error) | v0.2 (D6) | Convert explicitly with `number()` / `parseInt()` |
| `arrayPush` / `objSet` mutation | **Breaking** (value semantics) | v0.2 (D15) | Assign result (`a = arrayPush(a, v)`) or use `a[len(a)] = v;` |
| Unbounded execution | **Breaking** (default budgets on) | v0.3 (D10) | Pass explicit `VMConfig` / `limits` if needed |
| `interp` `strictTypes: false` | Non-standard legacy embed option | v0.2 | Keep default (`true`) to match the Go VM |

---

## 4. Migration Playbooks

### 4.1 Upgrading Scripts: v0.5 → v1.2 → v1.3

1. **Rename legacy extensions:** Rename `.poo` files to `.puls` and update `AppManifest.json` `script.source` / `script.bundle` paths.
2. **Migrate manifest handlers:** Replace `script.exports` / `script.services` arrays with:
   ```json
   "script": {
     "bundle": "scripts/main.json",
     "source": "scripts/main.puls",
     "handlers": [
       { "name": "analyze", "mode": "rpc" },
       { "name": "watcher", "mode": "service" }
     ]
   }
   ```
3. **Adopt `@handler` / `@on` (optional):** Replace boilerplate `registerHandler` / `on` calls at the bottom of scripts with `@handler` and `@on("event")`, or import utilities from `"pulsar:decorators"`.
4. **Update string workarounds:** Replace helper functions used to emit newlines with native `\n` escapes or template literals.
5. **Recompile with debug metadata & run checks:**
   ```bash
   bun run fmt -- --write scripts/*.puls
   bun run lint -- --manifest AppManifest.json scripts/main.puls
   bun run compile -- -g -s scripts/main.puls scripts/main.json
   ```
   Bytecode v2/v3 bundles continue to load on the v1.3 VM, but recompiling to Bytecode v4 is required for rest parameters, decorators, and `localNames` debugger support.

### 4.2 Upgrading Go VM Embedders: `vm/v1.2.0` → `vm/v1.4.0`

1. **Bump `go.mod`:**
   ```bash
   GOPRIVATE=github.com/PulsarDynamics/* go get github.com/PulsarDynamics/pulsarscript/vm@v1.4.0
   ```
   (100% backward compatible with `vm/v1.2.0` callers — existing `NewVM`, `DispatchHandler`, `Tick`, and `Debugger` code compiles unchanged.)
2. **Adopt structured disassembly (`.puls.decomp`):**
   ```go
   disasm := pulsarscriptvm.DisassembleStructured(mod)
   decomp := pulsarscriptvm.FormatDecomp(pulsarscriptvm.DecompMeta{
       AppID:          appID,
       Version:        appVersion,
       BytecodeSHA256: bytecodeHash,
       Compiler:       mod.Compiler,
       Exports:        exports,
       Services:       services,
   }, disasm)
   ```
3. **Attach runtime hooks (optional):**
   ```go
   err := vm.AddHook(pulsarscriptvm.FunctionHook{
       ID:             "h1",
       TargetName:     "add",
       Point:          pulsarscriptvm.HookAfter,
       HasReturnValue: true,
       ReturnValue:    pulsarscriptvm.Number(69),
   })
   ```
4. **Use live debugger mutations (optional):**
   ```go
   dbg := pulsarscriptvm.NewDebugger(vm)
   dbg.AddIPBreakpoint(retIP)
   snap := dbg.Continue()
   if snap.Opcode == "RETURN" {
       _ = dbg.SetReturnValue(pulsarscriptvm.Number(69))
   }
   snap = dbg.Continue()
   top, _ := vm.TopOfStack()
   ```
