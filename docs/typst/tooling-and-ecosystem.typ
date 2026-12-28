#import "template.typ": pulsar-doc, callout, doc-table, accent

#show: pulsar-doc.with(
  title: "Tooling & Ecosystem Guide",
  subtitle: "Compilers, runtimes, formatter, linter, LSP, VS Code extension, WASM, and CI automation.",
  category: "Developer Ecosystem",
  outline-depth: 2,
)

Great language tooling matters as much as syntax. This guide covers installing and using the PulsarScript compilers, runtimes, formatter, linter, manifest validator, debugger, LSP server, VS Code extension, and CI automation.

#v(4pt)

= 1. Prerequisites & Package Management

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Tool], [Purpose], [Notes]),
  [#strong[Bun] (#raw("1.4.x"))],
  [TypeScript compiler (#raw("compile.ts")), formatter, linter, LSP, REPL, conformance runner, doc/site generator],
  [Install via #raw("bun install --frozen-lockfile")],
  [#strong[pnpm]],
  [JS/TS package management (e.g., #raw("editors/vscode"))],
  [Use #raw("pnpm") instead of #raw("npm")],
  [#strong[Go] (#raw("1.24+"))],
  [Go VM (#raw("vm/")), #raw("vmrun"), #raw("pulsarc"), WASM compiler],
  [Private module: set #raw("GOPRIVATE=github.com/PulsarDynamics/*")],
)

To import the Go VM from another Go repository:

#raw("GOPRIVATE=github.com/PulsarDynamics/* go get github.com/PulsarDynamics/pulsarscript/vm@v1.4.0", lang: "bash", block: true)

#v(4pt)

= 2. Compilers (#raw("compile.ts") & #raw("pulsarc"))

== 2.1 TypeScript Compiler (#raw("compile.ts"))

#raw("bun run compile -- [options] <input.puls> [output.json]", lang: "bash", block: true)

#doc-table(
  columns: (1.4fr, 2.6fr),
  headers: ([Flag], [Description]),
  [#raw("--check"), #raw("-c")],
  [Parse, link, and run semantic analysis only; emit no bytecode],
  [#raw("--emit-sourcemap"), #raw("-s")],
  [Include #raw("lineMap") / #raw("sources") / #raw("fileMap") for accurate error locations],
  [#raw("--debug"), #raw("-g")],
  [Include source map #strong[plus] #raw("localNames") for step debuggers],
  [#raw("--help"), #raw("-h")],
  [Show usage],
)

Every compiled file carries a versioned header (#raw("format"), #raw("version: 4"), #raw("compiler"), #raw("sourceHash")). Build tools compare #raw("sourceHash") against the #raw(".puls") source to detect stale bundles.

== 2.2 Self-Hosted Go CLI (#raw("pulsarc"))

Located at #raw("vm/cmd/pulsarc"), it bundles the compiler, runner, formatter, linter, manifest validator, LSP, and REPL in a single Go binary:

#raw("cd vm\ngo run ./cmd/pulsarc compile -g -s script.puls script.json\ngo run ./cmd/pulsarc run script.puls\ngo run ./cmd/pulsarc fmt --check script.puls\ngo run ./cmd/pulsarc lint --manifest AppManifest.json script.puls\ngo run ./cmd/pulsarc validate-manifest AppManifest.json\ngo run ./cmd/pulsarc lsp\ngo run ./cmd/pulsarc repl", lang: "bash", block: true)

Pass #raw("--bundle <path>") to test against an external compiler bytecode bundle instead of the embedded one.

== 2.3 Integration with PulsarOS (#raw("PULSARSCRIPT_COMPILE"))

#raw("fruit build"), #raw("fruit dev"), and #raw("pulsaros-api") (for optional server-side hook compilation) invoke whatever command is set in #raw("PULSARSCRIPT_COMPILE"):

#raw("export PULSARSCRIPT_COMPILE=\"bun run /path/to/pulsarscript/compile.ts\"", lang: "bash", block: true)

#v(4pt)

= 3. Runtimes, REPL & Debuggers

== 3.1 Go VM Runner (#raw("vmrun"))

#raw("cd vm && go run ./cmd/vmrun [options] <bytecode.json>", lang: "bash", block: true)

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Flag], [Default], [Description]),
  [#raw("-disasm")],
  [#raw("false")],
  [Print bytecode disassembly and exit],
  [#raw("-inspect")],
  [#raw("false")],
  [Run top-level init and list registered handlers],
  [#raw("-step")],
  [#raw("false")],
  [Single-step instruction mode],
  [#raw("-debug")],
  [#raw("false")],
  [Interactive source-level breakpoint debugger],
  [#raw("-sandbox-root <dir>")],
  [#raw("\"\"")],
  [Enable sandboxed #raw("fsRead")/#raw("fsWrite")/#raw("fsList")/#raw("fsExists")],
  [#raw("-seed <n>")],
  [#raw("0")],
  [Deterministic PRNG seed (#raw("0") = non-deterministic)],
  [#raw("-max-steps <n>")],
  [#raw("10,000,000")],
  [Step budget (#raw("0") = unlimited)],
  [#raw("-timeout <dur>")],
  [#raw("10s")],
  [Wall-time budget (#raw("0") = unlimited)],
  [#raw("-max-stack <n>")],
  [#raw("1024")],
  [Value stack depth limit],
  [#raw("-max-string <bytes>")],
  [#raw("16 MiB")],
  [Max bytes per string],
  [#raw("-max-elements <n>")],
  [#raw("1,000,000")],
  [Max elements per array/object],
  [#raw("-max-memory <bytes>")],
  [#raw("256 MiB")],
  [Max estimated live VM memory],
  [#raw("-max-heap <n>")],
  [#raw("1,000,000")],
  [Max live heap objects],
)

== 3.2 Interactive REPL

#raw("bun run repl\n# or test scripted REPL commands:\nbun run test-repl", lang: "bash", block: true)

See #text(fill: accent)[#raw("REPL.md")] for REPL commands and inspection helpers.

== 3.3 WebAssembly VM & Browser Script Studio

#raw("bun run build:wasm   # builds site/pulsarvm.wasm + .br/.gz + site/wasm_exec.js\nbun run gen:site     # regenerates docs, schemas, llms.txt, and site/pulsar-runtime.js\nbun run site         # serves the docs portal and Script Studio locally", lang: "bash", block: true)

The browser Script Studio runs the real Go VM compiled to WebAssembly with an in-memory mock host (#raw("fs.*"), #raw("kv.*"), events) and interactive breakpoints.

== 3.4 Bytecode Decompilation (#raw(".puls.decomp")) & Live API Debugging

On #raw("pulsaros-api"), installed PulsarScript apps support:

#enum.item(1)[#raw("POST /v1/apps/{appId}/debug/decompile") — Generates #raw("<script>.puls.decomp") with function addresses and #raw("OpReturn") offsets (#raw("retIPs")), optionally saving to #raw("Decompiled/<appId>/<version>/<script>.puls.decomp") when #raw("saveToFiles: true").]
#enum.item(2)[#raw("POST /v1/apps/{appId}/debug/sessions") — Opens an ephemeral interactive debugger with line/function/IP breakpoints and live paused mutation (#raw("setLocal"), #raw("setGlobal"), #raw("setReturnValue")).]
#enum.item(3)[#raw("/v1/apps/{appId}/hooks") — Registers per-user #raw("before"), #raw("after"), or #raw("replace") hooks (unlocked strictly after decompiling the installed bytecode hash).]

#v(4pt)

= 4. Formatter (#raw("bun run fmt"))

Formats #raw(".puls") files into one canonical AST style:

#raw("bun run fmt -- --write scripts/*.puls   # rewrite files in place\nbun run fmt -- --check scripts/*.puls   # exit 1 if unformatted (CI gate)\ncat script.puls | bun run fmt -- --stdin", lang: "bash", block: true)

#v(4pt)

= 5. Linter (#raw("bun run lint"))

Runs static analysis, deprecation checks, and #raw("AppManifest.json") capability validation:

#raw("bun run lint -- scripts/main.puls\nbun run lint -- --manifest AppManifest.json --max-warnings 0 scripts/main.puls\nbun run lint -- --json scripts/main.puls", lang: "bash", block: true)

#doc-table(
  columns: (1.4fr, 2.6fr),
  headers: ([Rule], [Meaning]),
  [#raw("syntax-error")],
  [Lexical or parse failure],
  [#raw("no-unused-vars")],
  [Declared variable/parameter is never read (prefix with #raw("_") to silence)],
  [#raw("no-shadow")],
  [Inner declaration shadows an outer binding],
  [#raw("unreachable-code")],
  [Statements after #raw("return"), #raw("break"), or #raw("continue")],
  [#raw("deprecated-function")],
  [Calls a function decorated with #raw("@deprecated")],
  [#raw("deprecated-host-call")],
  [Calls a #raw("hostapi.json") entry marked #raw("\"deprecated\"")],
  [#raw("wrong-arity")],
  [Incorrect argument count for user or built-in/host call],
  [#raw("no-unknown-host-call")],
  [Calls a function missing from #raw("vm/hostapi.json")],
  [#raw("missing-capability")],
  [Calls a capability-gated host API not listed in #raw("AppManifest.json") #raw("permissions.scopes")],
)

#v(4pt)

= 6. Manifest Validation & App Packaging

Apps declare scripts and permissions in #raw("AppManifest.json") validated against #raw("contracts/app_manifest.schema.json"):

#raw("cd vm && go run ./cmd/pulsarc validate-manifest path/to/AppManifest.json", lang: "bash", block: true)

In #raw("pulsaros-api"), #raw("fruit build") and #raw("appbundle package") compile stale scripts, validate declared vs. registered handlers, and pack #raw(".pulsar") archives.

#v(4pt)

= 7. LSP & IDE Integrations

== 7.1 VS Code Extension (#raw("editors/vscode"))

Features:

- Live syntax, semantic, deprecation, and #raw("AppManifest.json") capability diagnostics
- Quick Fixes (#raw("CodeAction")) to add missing capability scopes to #raw("AppManifest.json") or prefix unused variables with #raw("_")
- Completions, hover docs, signature help, document symbols, and cross-file Go to Definition for all 100 #raw("hostapi.json") functions and #raw("\"pulsar:decorators\"")
- Canonical AST formatting and built-in snippets (#raw("handler"), #raw("on"), #raw("reg"), #raw("impdec"), #raw("imp"), #raw("fn"), #raw("efn"), #raw("forof"), #raw("tryc"), #raw("cdec"))

Build and install the #raw(".vsix") locally:

#raw("pnpm --dir editors/vscode install\nbun run build:vscode\npnpm --dir editors/vscode run package\ncode --install-extension editors/vscode/pulsarscript-1.3.0.vsix", lang: "bash", block: true)

Settings:

- #raw("pulsarscript.manifestPath") — Explicit path to #raw("AppManifest.json") (auto-discovered when omitted).
- #raw("pulsarscript.serverCommand") — Custom LSP command array (leave empty #raw("[]") to use the bundled Node.js server).

== 7.2 Other Editors (Neovim, Helix, Zed, Emacs)

Start the language server over stdio with either:

#raw("bun run lsp\n# or standalone Go binary:\npulsarc lsp", lang: "bash", block: true)

Configure your editor's LSP client to attach to filetype #raw("pulsarscript") (#raw(".puls"), #raw(".poo")) using either command.

#v(4pt)

= 8. Quality, Fuzzing & Release Automation

#raw("# TypeScript checks\nbun run typecheck\nbun test\nbun run conformance -- --require-vm --require-wasm\nbun run fuzz:compiler -- --iterations 5000\n\n# Go VM checks\ncd vm\ngofmt -l .\ngo vet ./...\nGOOS=js GOARCH=wasm go vet ./cmd/vmwasm\ngo test -race ./...\ngo test -fuzz=FuzzLoadModuleAndRun -fuzztime=5s .\n\n# Regenerate docs & site assets\nbun run gen:hostapi   # refreshes SPEC.md §8 from vm/hostapi.json\nbun run gen:site      # refreshes site/docs-data.js, schemas, llms.txt, and HTML", lang: "bash", block: true)

CI workflows (#raw(".github/workflows/")):

- #raw("ci.yml") — Runs PR typecheck, tests, conformance, and Go vet/tests.
- #raw("nightly.yml") — Runs extended compiler & Go VM fuzzing plus benchmarks.
- #raw("wasm-release.yml") — Automatically tags #raw("wasm/vX.Y.Z") and attaches pre-built WASM assets on #raw("main").
