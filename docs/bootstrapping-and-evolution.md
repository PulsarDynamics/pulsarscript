# Self-Hosting, Go/WASM Unification & Language Evolution Guide

This document is the long-term engineering playbook for maintaining and evolving PulsarScript once the compiler and developer tooling are **self-hosted in PulsarScript** (`compiler/*.puls`, `tools/*.puls`) and packaged inside **Go and Go WebAssembly** (`vm/pulsarc`, `vm/cmd/pulsarc`, `vm/cmd/vmwasm`).

Use this reference whenever you need to decide **whether a change belongs in PulsarScript or Go**, **whether you need to re-bootstrap**, or **how to sequence chicken-and-egg upgrades** (such as new syntax or a new bytecode version) without needing TypeScript.

---

## 1. Architecture & Separation of Responsibilities

Once bootstrapped and unified on Go + Go WASM (completing Decision A1 / `LANG-16`), the codebase splits cleanly into three layers:

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 1. PulsarScript Layer (compiler/*.puls, tools/*.puls)                     │
│    • Lexer, Pratt/RD Parser, AST, Static Module Linker                    │
│    • Semantic Analyzer, Constant Folding, Peephole Optimizer              │
│    • Bytecode Emitter + SHA-256 sourceHash                                │
│    • Standard virtual modules ("pulsar:decorators", future "pulsar:*")    │
│    • Formatter, Linter, Manifest Validator, LSP Analysis                  │
│                     │ compiles to                                         │
│                     ▼                                                     │
│          vm/pulsarc/pulsarc.bundle.json (Stage 2 Fixed-Point JSON)        │
└─────────────────────┬─────────────────────────────────────────────────────┘
                      │ //go:embed
        ┌─────────────┴─────────────────────────────┐
        ▼                                           ▼
┌───────────────────────────────┐   ┌───────────────────────────────────────┐
│ 2. Native Go CLI              │   │ 3. Browser / Editor WebAssembly       │
│    vm/cmd/pulsarc             │   │    vm/cmd/vmwasm -> pulsarvm.wasm     │
│    • compile / --run / repl   │   │    • In-browser compile + execution   │
│    • fmt / lint / lsp (stdio) │   │    • Breakpoint debugger + Studio UI  │
└───────────────┬───────────────┘   └───────────────────┬───────────────────┘
                └───────────────────┬───────────────────┘
                                    ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ 4. Core Go Runtime Engine (package vm — imported by pulsaros-api)         │
│    • Bytecode loader & verifier (LoadModule, VerifyModule, v0..vN compat) │
│    • Stack VM execution loop, closures/upvalues, async suspend/resume     │
│    • Copy-on-write persistent arrays & objects (cow.go)                   │
│    • Step, wall-time, stack, and live-memory budgets                      │
│    • Core built-ins (builtins.go) & host registry (hostapi.json)          │
└───────────────────────────────────────────────────────────────────────────┘
```

### Why `package vm` and `package pulsarc` Are Separate Go Packages

- **`github.com/PulsarDynamics/pulsarscript/vm`** contains **only** the execution engine, verifier, debugger, and `hostapi.json`. Production servers (`pulsaros-api`) import this package to run pre-compiled `.pulsar` app bundles and pay **zero memory or binary-size cost** for the compiler.
- **`github.com/PulsarDynamics/pulsarscript/vm/pulsarc`** embeds `pulsarc.bundle.json` via `//go:embed` and wraps it in a clean Go API (`pulsarc.Compile(...)`). Both `vm/cmd/pulsarc` (CLI) and `vm/cmd/vmwasm` (`pulsarvm.wasm`) import this subpackage.
- **VS Code (`editors/vscode/src/extension.ts`)** remains a ~128-line JavaScript/TypeScript shim only because VS Code's Extension Host API requires JS; all actual diagnostics, formatting, hover, and completions come from spawning `pulsarc lsp` (or loading `pulsarvm.wasm`).

---

## 2. Quick Decision Matrix: PulsarScript vs. Go

Before starting any change, find your scenario in this table:

| Scenario | Edit `.puls` (`compiler/` or `tools/`)? | Edit Go (`vm/`)? | Edit `vm/hostapi.json`? | Bump Bytecode Version? | Re-run Bootstrap? |
| --- | --- | --- | --- | --- | --- |
| **A. New syntax / sugar** lowering to existing opcodes (`switch`, `?.`, `??`, destructuring, default params, `++`) | **Yes** | No | No | No | **Yes** |
| **B. Static checks, optimizer passes, warnings, formatter, linter, LSP** | **Yes** | No | No | No | **Yes** |
| **C. New or updated `"pulsar:*"` virtual stdlib module** | **Yes** | No | No | No | **Yes** |
| **D. VM speedups, CoW/memory tuning, debugger fixes, WASM JS glue** | No | **Yes** | No | No | **No** |
| **E1. New native built-in or host call** (used by user apps/scripts) | No *(loaded dynamically)* | **Yes** | **Yes** | No | **No** |
| **E2. Using that new native built-in inside `compiler/*.puls` itself** | **Yes** *(Step 2)* | **Yes** *(Step 1)* | **Yes** *(Step 1)* | No | **Yes** *(Step 2)* |
| **F. Brand-new VM opcode or chunk metadata field** | **Yes** *(Step 2)* | **Yes** *(Step 1)* | No | **Yes** (`N -> N+1`) | **Yes** *(Step 2)* |
| **G. Retiring an old bytecode version** (dropping `N-2` loader support) | No | **Yes** | No | No | **No** *(provided bundle is `>= N-1`)* |

---

## 3. How the 3-Stage Fixed-Point Bootstrap Works

Whenever you change `compiler/*.puls` (or `tools/*.puls`), you rebuild `vm/pulsarc/pulsarc.bundle.json` through three stages:

1. **Stage 0 → Stage 1:** The **currently committed** `pulsarc` (running the old `pulsarc.bundle.json` on the Go VM) compiles your edited `compiler/main.puls` into **`stage1.json`**.
   - *What `stage1.json` is:* A bytecode bundle **emitted by the old compiler's codegen rules**, containing **your new compiler's logic**.
2. **Stage 1 → Stage 2:** The Go VM runs `stage1.json` on the exact same `compiler/main.puls` to produce **`stage2.json`**.
   - *What `stage2.json` is:* A bytecode bundle **emitted by your new compiler's codegen rules**, containing **your new compiler's logic**.
3. **Stage 2 → Stage 3:** The Go VM runs `stage2.json` on `compiler/main.puls` to produce **`stage3.json`**.
4. **Fixed-Point Gate:** Assert byte-for-byte equality:
   - `stage1.json != stage2.json` is **completely normal** whenever you change constant folding, opcode selection, register/local allocation, or header strings—because Stage 1 was emitted by the old codegen while Stage 2 was emitted by the new codegen.
   - **`stage2.json == stage3.json` MUST always be byte-for-byte identical.** If they differ, your compiler is non-deterministic or miscompiling itself—stop and fix before committing.

Once `stage2.json == stage3.json` and the conformance suite passes (`312+` cases), `stage2.json` replaces `vm/pulsarc/pulsarc.bundle.json`.

---

## 4. Detailed Scenario Playbooks

### Scenario A — Adding New Syntax or Language Sugar (PulsarScript Only)

Suppose you want to add nullish coalescing (`a ?? b`), `switch` statements, default function arguments (`function greet(name = "world")`), or destructuring (`var { x, y } = pt`). Because all of these lower to **existing Bytecode v4 opcodes** (`JUMP_IF_FALSE`, `EQUAL`, `CONST`, `INDEX_GET`, `SET_LOCAL`), **you do not touch a single line of Go.**

#### The Chicken-and-Egg Rule
> **Never use brand-new syntax inside `compiler/*.puls` in the same commit that introduces that syntax.**

Why? During `Stage 0 → Stage 1`, the **existing** `pulsarc.bundle.json` parses `compiler/*.puls`. That existing binary does not know what `??` or `switch` means yet!

#### Safe Two-Step Workflow
1. **Commit 1 — Teach the compiler the new syntax (written using old syntax):**
   - Update `SPEC.md` and add conformance `.puls` + `.expected` cases.
   - Implement lexing/parsing/analysis/codegen for the new construct in `compiler/lexer.puls`, `compiler/parser.puls`, `compiler/analyzer.puls`, and `compiler/codegen.puls` using **only already-supported PulsarScript constructs**.
   - Run the 3-stage bootstrap (`stage2 == stage3`) and update `vm/pulsarc/pulsarc.bundle.json`.
   - Run conformance tests on Go VM + WASM VM. Commit both `compiler/*.puls` and `vm/pulsarc/pulsarc.bundle.json`.
2. **Commit 2 (Optional) — Dogfood the new syntax inside `compiler/*.puls`:**
   - Because the committed `pulsarc.bundle.json` (now Stage 0!) already understands the new syntax, you can now freely refactor `compiler/*.puls` to use `??` or `switch`, re-run the bootstrap, and verify `stage2 == stage3`.

```puls
// Inside compiler/codegen.puls (Commit 1): lowering `a ?? b` using existing syntax & opcodes
function compileNullishCoalesce(ctx, expr) {
  compileExpr(ctx, expr.left);
  // Duplicate or store in a synthetic temp local, compare with nil, jump over right if non-nil
  var tempSlot = allocateTempLocal(ctx);
  emit(ctx, OP_SET_LOCAL, tempSlot);
  emit(ctx, OP_CONST, addConstant(ctx, nil));
  emit(ctx, OP_NOT_EQUAL);
  var keepLeftJump = emitPlaceholder(ctx, OP_JUMP_IF_FALSE);
  var doneJump = emitPlaceholder(ctx, OP_JUMP);
  patchJump(ctx, keepLeftJump);
  emit(ctx, OP_POP);
  compileExpr(ctx, expr.right);
  patchJump(ctx, doneJump);
}
```

---

### Scenario B — Adding Static Checks, Optimizer Passes, Formatter, or Linter Rules (PulsarScript Only)

Examples:
- Adding a new compile-time semantic check (e.g., unused local variable error/warning, stricter dead-code detection, or optional type annotations).
- Adding peephole optimizations or function inlining in `compiler/codegen.puls`.
- Adjusting formatting rules in `tools/formatter.puls` or lint rules in `tools/linter.puls`.

#### Watchout When Tightening Errors
During `Stage 1 → Stage 2`, **your newly compiled Stage 1 analyzer immediately analyzes `compiler/*.puls` itself** with the stricter rule!
- If `compiler/*.puls` violates your new check (for instance, an unreachable statement after `return` inside `compiler/parser.puls`), Stage 1 will reject `compiler/*.puls` and tell you the exact file and line.
- Clean up those lines in `compiler/*.puls`, re-run the bootstrap, and confirm `stage2 == stage3`.

---

### Scenario C — Adding or Updating `"pulsar:*"` Standard Library Modules (PulsarScript Only)

Virtual modules like `"pulsar:decorators"` are pure PulsarScript source strings linked statically by `compiler/linker.puls`.
1. Add or update the module source in `compiler/stdlib_sources.puls` (or load from `stdlib/*.puls` embedded into `compiler/stdlib_sources.puls`).
2. Add conformance tests importing `"pulsar:<module>"`.
3. Re-run the 3-stage bootstrap so `vm/pulsarc/pulsarc.bundle.json` carries the new virtual module.
4. Rebuild `pulsarc` and `site/pulsarvm.wasm` — **no Go VM changes required**.

---

### Scenario D — VM Performance, Memory Accounting, Debugger, or WASM Host Changes (Go Only)

Examples:
- Making `vm/vm.go` opcode dispatch 20% faster.
- Tuning Conchon–Filliâtre CoW thresholds in `vm/cow.go` or memory caps in `vm/vm.go`.
- Fixing step-into/step-out edge cases in `vm/debugger.go`.
- Adding browser helper methods in `vm/cmd/vmwasm/main.go`.

Because **none of these change the `.puls` language grammar or the Bytecode JSON format**:
- You **do not** touch `compiler/*.puls`.
- You **do not** re-bootstrap `vm/pulsarc/pulsarc.bundle.json`.
- Simply edit the `.go` files, run `cd vm && go test -race ./...`, and rebuild `pulsarc` / `site/pulsarvm.wasm` (`bun run build:wasm` or `go build`). Your existing `pulsarc.bundle.json` automatically benefits from the faster Go VM!

---

### Scenario E — Adding or Deprecating a Built-in or Host Function (`hostapi.json` + Go)

Suppose you add a new core built-in `sha256(s)` in `vm/builtins.go` or a new capability-gated host function `fsWatch(path)` in `vm/hostapi.json`.

#### Case E1: Only user scripts/apps call the new function (Zero Re-Bootstrap!)
Because `vm/hostapi.go` embeds `vm/hostapi.json` and passes it dynamically into `pulsarc`'s `initCompiler(hostapiJson)` handler at startup:
1. Update `SPEC.md` and `vm/hostapi.json` (plus `builtins.go` if `"provider": "core"`).
2. Add conformance cases in `tests/conformance/`.
3. Rebuild the Go binary / WASM binary.
4. **`pulsarc.bundle.json` does NOT need to be re-bootstrapped**—it reads the updated `hostapi.json` at startup and immediately enforces the new function's arity, deprecation warnings, and `HOST_CALL` emission!

#### Case E2: You ALSO want `compiler/*.puls` itself to call the new built-in
Suppose after adding native `sha256(s)` to `vm/builtins.go` + `vm/hostapi.json`, you want to delete the pure-PulsarScript nibble-table `compiler/sha256.puls` and have `compiler/codegen.puls` call the fast native `sha256(source)` directly:
1. **First**, implement `sha256` in `vm/hostapi.json` + `vm/builtins.go` so the Go VM + `VerifyModule` accept `HOST_CALL "sha256"` and `HostAPIJSON()` advertises `sha256`.
2. **Second**, update `compiler/*.puls` to call `sha256(source)` and run the 3-stage bootstrap:
   - Stage 0 (`pulsarc.bundle.json` initialized with the **new** `HostAPIJSON()`) already sees `sha256` in its dynamic registry, so it compiles `compiler/*.puls` cleanly into `stage1.json` emitting `HOST_CALL "sha256"`!
   - Stage 1 and Stage 2 now execute native `sha256(source)` inside the Go VM, producing `stage2 == stage3`.

---

### Scenario F — Adding a Brand-New Opcode / Bumping Bytecode Version (Go + PulsarScript)

Suppose a future release (e.g., **Bytecode v5**) adds native bitwise opcodes (`BIT_AND = 53`, `BIT_XOR = 54`) or a new field in `FunctionEntry`.

Thanks to the **backward-compatibility loader rule** (`SPEC.md` §10: the Go VM always loads at least versions `N` and `N−1`), upgrading across bytecode versions never requires falling back to TypeScript:

```
  [v5 Go VM]  ──runs──▶  [Old v4 pulsarc.bundle.json]
                              │ compiles updated compiler/*.puls
                              ▼
                         [stage1.json]  (v4 container, contains v5 emitter!)
                              │ runs on [v5 Go VM] & compiles compiler/*.puls
                              ▼
                         [stage2.json]  (v5 container, contains v5 emitter!)
                              │ runs on [v5 Go VM] & compiles compiler/*.puls
                              ▼
                         [stage3.json]  (v5 container == stage2.json!)
```

#### Exact Step-by-Step Checklist
1. **Update Spec & Go VM first (`vm/`):**
   - Document the new opcode(s) and `version: 5` in `SPEC.md` §10.
   - Add the opcode constants and execution cases in `vm/vm.go`, plus operand counts and verification checks in `vm/hostapi.go` (`opcodeInfo` and `VerifyModule`).
   - Bump `BytecodeVersion` in `vm/` from `4` to `5`, keeping `LoadModule` accepting versions `0..5` (or `4..5` per the `N`/`N−1` policy).
   - Freeze a v4 bundle fixture in `vm/testdata/` and add a loader compatibility test in `vm/compat_test.go`.
   - Verify `cd vm && go test -race ./...` passes (**confirming the old v4 `pulsarc.bundle.json` still runs cleanly on the new v5 Go VM**).
2. **Update `compiler/*.puls` to emit Bytecode v5:**
   - Add the new `OP_*` constants and bump `BYTECODE_VERSION = 5` in `compiler/codegen.puls`.
   - Note: Just like Scenario A, if the new opcode corresponds to new syntax (like `&` / `^`), do not use `&` / `^` inside `compiler/*.puls` until *after* `pulsarc.bundle.json` is regenerated.
3. **Run the 3-Stage Bootstrap on the v5 Go VM:**
   - Stage 0 (v4 bundle on v5 VM) → `stage1.json`.
   - Stage 1 (on v5 VM) → `stage2.json` (`"version": 5`).
   - Stage 2 (on v5 VM) → `stage3.json` (`"version": 5`).
   - Verify `stage2.json == stage3.json`, write `stage2.json` to `vm/pulsarc/pulsarc.bundle.json`, and run the full conformance suite.

---

### Scenario G — Changing Existing Language Semantics

What if a bug fix or spec revision changes how an existing operator or built-in behaves (for example, changing how `substr` or `arraySlice` handles boundary indices)?

1. **Search `compiler/` and `tools/` first** (`grep` for the affected construct/built-in across `compiler/*.puls` and `tools/*.puls`) to see if the compiler relies on the old edge-case behavior.
2. Rewrite any affected call sites in `compiler/*.puls` so they behave identically under **both** the old and new semantics.
3. Apply the VM/compiler fix, add the regression conformance test, and run the 3-stage bootstrap (`stage2 == stage3`).

---

### Scenario H — Disaster Recovery ("I Broke `pulsarc.bundle.json`!")

If a buggy edit in `compiler/codegen.puls` produces invalid bytecode and overwrites your working bundle, recovery takes seconds because **compiled bundles are plain, deterministic, git-tracked JSON**:

1. **Level 1 — Restore from `HEAD` (instant):**
   ```bash
   git checkout HEAD -- vm/pulsarc/pulsarc.bundle.json
   ```
   Your Stage 0 seed is immediately restored; fix the bug in `compiler/*.puls` and re-run the bootstrap.
2. **Level 2 — Run a previously tagged Go `pulsarc` release:**
   ```bash
   go run github.com/PulsarDynamics/pulsarscript/vm/cmd/pulsarc@v1.4.0 compiler/main.puls stage1.json
   ```
3. **Level 3 — Re-seed from the historical TypeScript Stage 0 tag (audit / Trusting-Trust verification):**
   Even years after TypeScript is deleted from `main`, the git tag right before `LANG-16` retirement preserves the original `compile.ts` seed compiler, allowing anyone to reproduce the entire bootstrap chain from scratch for supply-chain auditing.

---

## 5. Golden Determinism Rules for `compiler/*.puls`

For `stage2.json == stage3.json` to hold across machines, OSes, and timezones, every file in `compiler/*.puls` and `tools/*.puls` **must obey four determinism invariants**:

1. **Never call non-deterministic functions during compilation:** Never call `clock()`, `random()`, `randomInt()`, or read wall-clock timestamps into constants, mangled identifiers, or headers.
2. **Canonical path separators:** Always normalize `\` to `/` inside `compiler/linker.puls` (`replace(path, "\\", "/")`) so `sources[]` arrays in multi-file bundles are identical on Windows, macOS, and Linux.
3. **Rely on sorted object iteration:** PulsarScript guarantees that `objKeys(o)`, `objValues(o)`, `objEntries(o)`, `for (var k of obj)`, and `jsonStringify(v)` iterate object keys in deterministic code-unit sorted order (`SPEC.md` §3.2, §5, §8). Never introduce hash-order-dependent logic.
4. **Canonical header & optional-field emission:** Always emit top-level bytecode fields in the fixed order (`format`, `version`, `compiler`, `sourceHash`, `constants`, `code`, `functions`, `lineMap`, `sources`, `fileMap`), omitting optional fields (`sources`, `fileMap`, `localNames`, `upvalues`, `selfSlot`, `variadic`) under the exact same conditions every run.
