#import "template.typ": pulsar-doc, callout, doc-table, accent

#show: pulsar-doc.with(
  title: "Release Notes & Migration Guide",
  subtitle: "Compatibility policy, release history, breaking changes, and upgrade playbooks.",
  category: "Releases & Upgrades",
  outline-depth: 2,
)

This document tracks PulsarScript releases, bytecode/host-API compatibility guarantees, breaking changes, deprecations, and upgrade playbooks for script authors and Go VM embedders.

#v(4pt)

= 1. Versioning & Compatibility Policy

- #strong[Language & Go VM tags:] Go embedders pin #raw("github.com/PulsarDynamics/pulsarscript/vm") using #strong[#raw("vm/vX.Y.Z")] tags.
- #strong[WASM tags:] Browser runtime releases use #strong[#raw("wasm/vX.Y.Z")] tags produced by #raw(".github/workflows/wasm-release.yml").
- #strong[Bytecode compatibility (N / N−1):] The Go VM guarantees loading of at least the current bytecode version (#strong[N]) and previous version (#strong[N−1]). Currently, Bytecode v4 VM loads versions #strong[0 through 4] and rejects unknown/future versions with an explicit error.
- #strong[Host API deprecations:] Entries in #raw("vm/hostapi.json") may carry #raw("\"deprecated\": \"<note>\""). #raw("SemanticAnalyzer") and the linter emit compile warnings for at least one minor release before removal.

#v(4pt)

= 2. Release History

== v1.4.1 (#raw("vm/v1.4.1") / #raw("wasm/v1.4.1"))

#strong[Bytecode Disassembler & #raw(".puls.decomp") Polish (#raw("vm/disasm.go")):]

- #strong[Exact function bounds & nested attribution:] Uses the compiler's pre-function skip #raw("OpJump") to compute #raw("EndAddress") and resolves the innermost enclosing function in #raw("fnIdxAt"), eliminating leaked inter-function #raw("goto")s and separating trailing top-level code (#raw("registerHandler(...)"), #raw("halt;")) into a dedicated #raw("// @main") section.
- #strong[Consistent parameter naming:] Unnamed parameter slots (including variadic rest slots) render as #raw("arg0"), #raw("arg1"), ... consistently across function headers, comments, and bodies when #raw("localNames") is absent.
- #strong[Cleaner control flow & expressions:] Adds #raw("Lxxxx:") jump-target labels, suppresses no-op #raw("JUMP 0") fallthrough #raw("goto")s, simplifies #raw("!!") double negations and flips comparisons on #raw("JUMP_IF_FALSE") (#raw("!(a >= b)") → #raw("a < b")), unwraps redundant outer parens, and uses dot notation on #raw("INDEX_SET 1").
- #strong[Noise reduction:] Suppresses redundant pure #raw("POP") statements (#raw("SET_LOCAL; GET_LOCAL; POP")) and marks unreachable compiler-emitted trailing #raw("CONST nil; RETURN") sequences as #raw("// (unreachable implicit return)").

#strong[Version Sync:]

- Bumped #raw("package.json"), #raw("compiler/codegen.puls"), #raw("vm/pulsarc") embedded compiler bundle, #raw("vm/cmd/vmwasm"), #raw("editors/vscode/package.json"), and rebuilt #raw("site/pulsarvm.wasm") (#raw(".br"), #raw(".gz")), docs site payload, and Typst PDFs to #raw("1.4.1").

== v1.4 (#raw("vm/v1.4.0") / #raw("wasm/v1.4.0"))

#strong[Go VM & WASM (#raw("github.com/PulsarDynamics/pulsarscript/vm"), #raw("pulsarvm.wasm")):]

- #raw("HostAPIJSON() string") — exposes embedded #raw("vm/hostapi.json") directly to Go callers.
- #strong[Self-hosted #raw("pulsarc") Go CLI (#raw("vm/cmd/pulsarc"), #raw("vm/pulsarc")):] standalone compiler, runner, formatter, linter, manifest validator, LSP, and REPL backed by the embedded compiler bundle.
- #strong[Structured disassembly & #raw(".puls.decomp") (#raw("vm/disasm.go")):]
  - #raw("DisassembleStructured(mod Module) Disassembly") (constants, sorted functions with #raw("EndAddress") and #raw("RetIPs"), annotated instructions, and text listing).
  - #raw("FormatDecomp(meta DecompMeta, d Disassembly) string") emitting #raw("@format pulsarscript-decomp/1").
- #strong[Runtime function hooks (#raw("vm/hooks.go")):]
  - #raw("AddHook(FunctionHook)"), #raw("RemoveHook(id)"), #raw("ClearHooks()"), #raw("Hooks()").
  - Supports #raw("HookBefore"), #raw("HookAfter") (with optional #raw("ReturnIP") targeting), and #raw("HookReplace") (with re-entrancy-guarded #raw("orig(...)") callable).
  - Accepts declarative #raw("ReturnValue") overrides or compiled #raw("HookModule") bytecode; executes inside shared step, time, memory, heap, and call-depth budgets with zero hot-path overhead when unhooked.
  - #raw("TopOfStack() (Value, bool)") helper for reading handler results.
- #strong[Debugger extensions (#raw("vm/debugger.go")):]
  - #raw("AddIPBreakpoint") / #raw("RemoveIPBreakpoint") / #raw("IPBreakpoints").
  - #raw("AddFunctionBreakpoint(name, onReturn)") / #raw("RemoveFunctionBreakpoint") / #raw("FunctionBreakpoints").
  - Live paused-state mutation: #raw("SetLocal(frameIdx, name, val)"), #raw("SetGlobal(name, val)"), #raw("SetReturnValue(val)") (valid when paused on #raw("OpReturn")).
- #strong[WASM #raw("1.4.0"):] rebuilt #raw("pulsarvm.wasm") runtime exposing version #raw("1.4.0") in lockstep with #raw("vm/v1.4.0").

#strong[Docs & PDFs:]

- Added the five core documentation manuals (#raw("language-reference.md"), #raw("getting-started.md"), #raw("standard-library.md"), #raw("tooling-and-ecosystem.md"), #raw("release-notes-and-migration.md")), #raw("docs/README.md"), and compiled Typst PDFs under #raw("docs/pdf/") (including the combined #raw("pulsarscript-handbook.pdf")).

== v1.3 (#raw("wasm/v1.3.0"))

#strong[Language & Compiler:]

- Bytecode #strong[v4]: adds #raw("CALL_APPLY") (opcode #raw("52")) and #raw("FunctionEntry.variadic") for rest parameters (#raw("...args")).
- Function decorators (#raw("@handler"), #raw("@on"), #raw("@deprecated"), custom decorators) and virtual standard decorator library #raw("\"pulsar:decorators\"") (13 exports).
- #raw("callApply(fn, args)") and #raw("applyDecorator(decorator, target, ctx)") core built-ins.
- VS Code extension updated to #raw("1.3.0") with decorator completions, snippets, and Quick Fixes.

#strong[Docs & Site:]

- Added static pre-rendered docs, #raw("llms.txt") / #raw("llms-full.txt"), and security/error/AI guides.

== v1.2 (#raw("vm/v1.2.0") / #raw("wasm/v1.2.0"))

- Bytecode #strong[v3]: #raw("CLOSURE"), #raw("GET_UPVALUE"), #raw("SET_UPVALUE"), #raw("CLOSE_UPVALUE"), #raw("upvalues"), #raw("selfSlot"), multi-file #raw("sources")/#raw("fileMap").
- First-class closures and function expressions with Lua-style upvalues.
- Build-time #raw("import") / #raw("export") module linking (#raw("Linker.ts")).
- Template literals #raw("`hi ${name}`"), string escapes (#raw("\\n"), #raw("\\t"), #raw("\\r"), #raw("\\\\"), #raw("\\\""), #raw("\\u{...}")), block comments #raw("/* ... */"), ternary #raw("?:"), hex #raw("0x...") and scientific #raw("1e3") literals.
- Conchon–Filliâtre copy-on-write persistent collections preserving D15 value semantics.
- Memory/heap/string/collection caps (#raw("MemoryLimitError")), #raw("RPCVMConfig"), #raw("ServiceVMConfig").
- Async host call suspension (#raw("ErrSuspended"), #raw("PendingHostCall"), #raw("ResumeAsync"), #raw("ContinueWithBudget")).
- Source-level #raw("Debugger"), formatter (#raw("fmt.ts")), linter (#raw("lint.ts")), stdio LSP (#raw("lsp/server.ts")), Go WASM VM (#raw("cmd/vmwasm")), and Browser Script Studio.

== v0.4 – v0.5 (#raw("vm/v0.4.0"), #raw("vm/v0.5.0"))

- Bytecode #strong[v2]: #raw("INDEX_GET"), #raw("INDEX_SET"), #raw("MOD"), #raw("FUNC"), #raw("CALL_VALUE"), #raw("ITER_ITEMS").
- Resolved defects D1–D19 (#raw("SPEC.md") §12), including:
  - Unified #raw("vm/hostapi.json") registry (D3, D5).
  - Default step/time budgets (D10).
  - Unified #raw("script.handlers") manifest shape (D12).
  - Accurate #raw("lineMap") across all expressions (D18) and clean #raw("return") unwinding inside #raw("try") (D19).

#v(4pt)

= 3. Breaking Changes & Deprecations

#doc-table(
  columns: (1.35fr, 1.15fr, 0.8fr, 2.0fr),
  headers: ([Item], [Change / Status], [Introduced], [Replacement / Action]),
  [#raw(".poo") file extension],
  [Deprecated (still compiles with warning)],
  [v0.4],
  [Rename scripts to #raw(".puls")],
  [#raw(".app") package extension],
  [Legacy (still read)],
  [v0.4],
  [Package apps as #raw(".pulsar")],
  [#raw("manifest.script.exports") / #raw("services")],
  [Deprecated (accepted with warning)],
  [v0.4 (D12)],
  [Use #raw("script.handlers: [{name, mode}]")],
  [#raw("loadModule()")],
  [#strong[Removed]],
  [v0.3 (D8)],
  [Use static #raw("import { ... } from \"./file.puls\";")],
  [Undeclared assignment (#raw("x = 1"))],
  [#strong[Breaking] (now compile error)],
  [v0.3 (D3)],
  [Declare with #raw("var x = 1;") or #raw("const x = 1;")],
  [Unknown function names],
  [#strong[Breaking] (now compile error)],
  [v0.3 (D3)],
  [Fix typo or add to #raw("vm/hostapi.json")],
  [Arithmetic on non-numbers],
  [#strong[Breaking] (runtime error)],
  [v0.2 (D6)],
  [Convert explicitly with #raw("number()") / #raw("parseInt()")],
  [#raw("arrayPush") / #raw("objSet") mutation],
  [#strong[Breaking] (value semantics)],
  [v0.2 (D15)],
  [Assign result (#raw("a = arrayPush(a, v)")) or use #raw("a[len(a)] = v;")],
  [Unbounded execution],
  [#strong[Breaking] (default budgets on)],
  [v0.3 (D10)],
  [Pass explicit #raw("VMConfig") / #raw("limits") if needed],
  [#raw("interp") #raw("strictTypes: false")],
  [Non-standard legacy embed option],
  [v0.2],
  [Keep default (#raw("true")) to match the Go VM],
)

#v(4pt)

= 4. Migration Playbooks

== 4.1 Upgrading Scripts: v0.5 → v1.2 → v1.3

#enum.item(1)[#strong[Rename legacy extensions:] Rename #raw(".poo") files to #raw(".puls") and update #raw("AppManifest.json") #raw("script.source") / #raw("script.bundle") paths.]
#enum.item(2)[#strong[Migrate manifest handlers:] Replace #raw("script.exports") / #raw("script.services") arrays with:]

#raw("\"script\": {\n  \"bundle\": \"scripts/main.json\",\n  \"source\": \"scripts/main.puls\",\n  \"handlers\": [\n    { \"name\": \"analyze\", \"mode\": \"rpc\" },\n    { \"name\": \"watcher\", \"mode\": \"service\" }\n  ]\n}", lang: "json", block: true)

#enum.item(3)[#strong[Adopt #raw("@handler") / #raw("@on") (optional):] Replace boilerplate #raw("registerHandler") / #raw("on") calls at the bottom of scripts with #raw("@handler") and #raw("@on(\"event\")"), or import utilities from #raw("\"pulsar:decorators\"").]
#enum.item(4)[#strong[Update string workarounds:] Replace helper functions used to emit newlines with native #raw("\\n") escapes or template literals.]
#enum.item(5)[#strong[Recompile with debug metadata & run checks:]]

#raw("bun run fmt -- --write scripts/*.puls\nbun run lint -- --manifest AppManifest.json scripts/main.puls\nbun run compile -- -g -s scripts/main.puls scripts/main.json", lang: "bash", block: true)

Bytecode v2/v3 bundles continue to load on the v1.3 VM, but recompiling to Bytecode v4 is required for rest parameters, decorators, and #raw("localNames") debugger support.

== 4.2 Upgrading Go VM Embedders: #raw("vm/v1.2.0") → #raw("vm/v1.4.0")

#enum.item(1)[#strong[Bump #raw("go.mod"):]]

#raw("GOPRIVATE=github.com/PulsarDynamics/* go get github.com/PulsarDynamics/pulsarscript/vm@v1.4.0", lang: "bash", block: true)

(100% backward compatible with #raw("vm/v1.2.0") callers — existing #raw("NewVM"), #raw("DispatchHandler"), #raw("Tick"), and #raw("Debugger") code compiles unchanged.)

#enum.item(2)[#strong[Adopt structured disassembly (#raw(".puls.decomp")):]]

#raw("disasm := pulsarscriptvm.DisassembleStructured(mod)\ndecomp := pulsarscriptvm.FormatDecomp(pulsarscriptvm.DecompMeta{\n    AppID:          appID,\n    Version:        appVersion,\n    BytecodeSHA256: bytecodeHash,\n    Compiler:       mod.Compiler,\n    Exports:        exports,\n    Services:       services,\n}, disasm)", lang: "go", block: true)

#enum.item(3)[#strong[Attach runtime hooks (optional):]]

#raw("err := vm.AddHook(pulsarscriptvm.FunctionHook{\n    ID:             \"h1\",\n    TargetName:     \"add\",\n    Point:          pulsarscriptvm.HookAfter,\n    HasReturnValue: true,\n    ReturnValue:    pulsarscriptvm.Number(69),\n})", lang: "go", block: true)

#enum.item(4)[#strong[Use live debugger mutations (optional):]]

#raw("dbg := pulsarscriptvm.NewDebugger(vm)\ndbg.AddIPBreakpoint(retIP)\nsnap := dbg.Continue()\nif snap.Opcode == \"RETURN\" {\n    _ = dbg.SetReturnValue(pulsarscriptvm.Number(69))\n}\nsnap = dbg.Continue()\ntop, _ := vm.TopOfStack()", lang: "go", block: true)
