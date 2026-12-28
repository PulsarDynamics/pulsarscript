#import "template.typ": pulsar-doc, callout, doc-table, accent

#show: pulsar-doc.with(
  title: "Getting Started with PulsarScript",
  subtitle: "Mental models, idioms, and step-by-step walkthroughs for new developers.",
  category: "Tutorials & Onboarding",
  outline-depth: 2,
)

Welcome to #strong[PulsarScript] — the small, sandboxed scripting language that powers PulsarOS app backends and runs identically in the TypeScript interpreter, the Go VM, and WebAssembly in the browser.

This guide teaches the #strong[mental models and everyday idioms] step by step before you dive into the dry #text(fill: accent)[Language Reference Manual].

#v(4pt)

= 1. Five Mental Models to Know First

If you come from JavaScript, Python, or Lua, keep these five rules in mind and PulsarScript will feel immediately predictable:

#enum.item(1)[#strong[Arrays and objects are immutable values.]]
  Built-ins like #raw("arrayPush") and #raw("objSet") return a #emph[new] container — they never mutate the old one. Either reassign the result (#raw("items = arrayPush(items, \"x\")")) or use element/property assignment statements (#raw("items[len(items)] = \"x\";")).

#enum.item(2)[#strong[Only #raw("nil") and #raw("false") are falsy.]]
  #raw("0"), #raw("\"\""), #raw("[]"), and #raw("{}") are all #strong[truthy]. Write #raw("if (count == 0)") or #raw("if (len(name) == 0)") instead of #raw("if (!count)").

#enum.item(3)[#strong[No surprise type coercion.]]
  #raw("1 == \"1\"") is #raw("false"), #raw("nil == false") is #raw("false"), and #raw("true + 1") is a runtime error. The one deliberate convenience is #raw("+") with a string (#raw("\"items: \" + 3") → #raw("\"items: 3\"")). Use #raw("number()"), #raw("parseInt()"), #raw("parseFloat()"), or #raw("toNumberOr()") when converting user input.

#enum.item(4)[#strong[Sandboxed by capability.]]
  All #strong[80 core functions] (math, strings, arrays, objects, JSON, dates, random) work everywhere. The #strong[20 host functions] (filesystem, KV store, window events, IPC) require matching scopes declared in #raw("AppManifest.json").

#enum.item(5)[#strong[Bounded execution by default.]]
  Every script runs under step, wall-time, call-depth, and memory limits. Infinite loops and runaway allocations stop cleanly with uncatchable budget errors.

#v(4pt)

= 2. Install & Run "Hello, World!"

== Option A: Bun + Go VM (full developer setup)

#raw("bun install\nbun run repl", lang: "bash", block: true)

Save #raw("hello.puls"):

#raw("var name = \"Pulsar\";\nprint(`Hello, ${name}!`);", lang: "js", block: true)

Compile to Bytecode v4 JSON and run it on the Go VM:

#raw("bun run compile -- -g hello.puls hello.json\ncd vm && go run ./cmd/vmrun ../hello.json", lang: "bash", block: true)

== Option B: Standalone #raw("pulsarc") CLI (no Bun required)

#raw("cd vm && go run ./cmd/pulsarc run ../hello.puls", lang: "bash", block: true)

#v(4pt)

= 3. Tutorial 1: Variables, Strings, Functions & Closures

Use #raw("var") for bindings that change and #raw("const") for bindings that should stay fixed. Template literals use backticks with #raw("${...}") interpolation, and functions are first-class values that capture enclosing variables as closures:

#raw("const taxRate = 0.08;\n\nfunction makeCounter(start) {\n  var count = start;\n  return function(step) {\n    count += step;\n    return count;\n  };\n}\n\nvar inc = makeCounter(10);\nprint(`first: ${inc(1)}`);\nprint(`second: ${inc(4)}`);\n\nvar subtotal = 100;\nvar total = subtotal + subtotal * taxRate;\nprint(`Total: $${round(total * 100) / 100}`);", lang: "js", block: true)

#v(4pt)

= 4. Tutorial 2: Arrays, Objects & Value Semantics

Work with collections using #raw("for...of"), higher-order helpers (#raw("arrayMap"), #raw("arrayFilter"), #raw("arrayReduce"), #raw("arraySort")), and copy-on-write assignment statements:

#raw("var tasks = [\n  {title: \"Write spec\", done: true, points: 3},\n  {title: \"Build VM\", done: false, points: 8},\n  {title: \"Add docs\", done: false, points: 5}\n];\n\n// Keep an immutable snapshot before modifying `tasks`.\nvar snapshot = tasks;\ntasks[len(tasks)] = {title: \"Ship v1.3\", done: false, points: 2};\n\nprint(`snapshot len: ${len(snapshot)}`);\nprint(`tasks len: ${len(tasks)}`);\n\nvar open = arrayFilter(tasks, function(t) {\n  return !t.done;\n});\n\nvar sorted = arraySort(open, function(a, b) {\n  return b.points - a.points;\n});\n\nvar labels = arrayMap(sorted, function(t) {\n  return `${t.title} (${t.points}pt)`;\n});\n\nvar totalPoints = arrayReduce(open, function(sum, t) {\n  return sum + t.points;\n}, 0);\n\nprint(`Open tasks:\\n${arrayJoin(labels, \"\\n\")}`);\nprint(`Total remaining points: ${totalPoints}`);", lang: "js", block: true)

Notice how #raw("snapshot") still has length #raw("3") even after appending to #raw("tasks"). Because arrays and objects are values, sharing snapshots between functions is always safe.

#v(4pt)

= 5. Tutorial 3: Safe Parsing & Error Handling

Prefer safe parsing functions (#raw("parseInt"), #raw("parseFloat"), #raw("toNumberOr")) for untrusted text, and reserve #raw("try")/#raw("catch") for unexpected runtime failures. Caught errors expose #raw("{kind, line, message, stack}"):

#raw("function parsePort(raw) {\n  var port = parseInt(raw, 10);\n  if (port == nil || port < 1 || port > 65535) {\n    return toNumberOr(raw, 8080);\n  }\n  return port;\n}\n\nprint(parsePort(\"3000\"));\nprint(parsePort(\"12px\"));\nprint(parsePort(\"invalid\"));\n\nfunction divideSafe(a, b) {\n  try {\n    return a / b;\n  } catch (e) {\n    print(`error kind=${e.kind} line=${e.line} frames=${len(e.stack)}`);\n    return nil;\n  }\n}\n\nprint(divideSafe(10, 2));\nprint(divideSafe(10, 0));", lang: "js", block: true)

Tip: Never branch on #raw("e.message") text — it can differ between the TypeScript interpreter and Go VM. Branch on your own return values or #raw("e.kind").

#v(4pt)

= 6. Tutorial 4: Modules & Decorators

Split reusable helpers into separate #raw(".puls") files using #raw("import")/#raw("export"), and use decorators from #raw("\"pulsar:decorators\"") (or the built-in #raw("@handler") / #raw("@on")) to wire entry points cleanly:

#raw("// math_utils.puls\nexport function clampPercent(n) {\n  return clamp(round(n), 0, 100);\n}", lang: "js", block: true)

#raw("// app.puls\nimport { clampPercent } from \"./math_utils.puls\";\nimport { handler, memoize } from \"pulsar:decorators\";\n\n@handler(\"normalizeScore\")\n@memoize(64)\nfunction normalizeScore(raw) {\n  return clampPercent(raw);\n}", lang: "js", block: true)

When compiling #raw("app.puls"), #raw("compile.ts") automatically links #raw("math_utils.puls") and the virtual #raw("\"pulsar:decorators\"") module into a single self-contained bytecode file.

#v(4pt)

= 7. Tutorial 5: Step Through Code with the Debugger

Compile with #strong[#raw("-g")] so the bytecode includes source line numbers and local variable names:

#raw("bun run compile -- -g -s hello.puls hello.json\ncd vm && go run ./cmd/vmrun -debug ../hello.json", lang: "bash", block: true)

Inside the interactive debugger you can set line breakpoints, inspect frames/locals/globals, and step (#raw("in"), #raw("over"), #raw("out"), #raw("step")). To try debugging visually with zero setup, open the Browser Script Studio (#raw("bun run site")) and click #strong[Debug].

#v(4pt)

= 8. Where to Go Next

- #strong[#text(fill: accent)[Build Your First PulsarOS App: Disk Peek]] — Full end-to-end app with #raw("AppManifest.json"), UI SDK, linter, and WASM testing.
- #strong[#text(fill: accent)[Decorators Guide]] — Deep dive into #raw("@handler"), #raw("@on"), #raw("\"pulsar:decorators\""), and custom decorator libraries.
- #strong[#text(fill: accent)[Standard Library & API Docs]] — Complete catalog of all 100 built-in/host functions, decorator exports, and Go/TS embedding APIs.
- #strong[#text(fill: accent)[Tooling & Ecosystem Guide]] — Compiler, formatter, linter, LSP, VS Code extension, and CI workflows.
- #strong[#text(fill: accent)[Language Reference Manual]] — Exact grammar, semantics, edge cases, and Bytecode v4 spec.
