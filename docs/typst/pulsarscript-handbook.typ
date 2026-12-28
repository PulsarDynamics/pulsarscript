#import "template.typ": pulsar-doc, callout, doc-table, part-divider, accent

#show: pulsar-doc.with(
  title: "PulsarScript Handbook",
  subtitle: "Complete guide, language reference, standard library, tooling, and migration documentation for PulsarScript v1.4.",
  category: "COMPLETE HANDBOOK",
  outline-depth: 2,
)

#part-divider(label: "Part I", title: "Getting Started with PulsarScript", subtitle: "Mental models, idioms, and step-by-step walkthroughs for new developers.")
= Part I: Getting Started with PulsarScript

Welcome to #strong[PulsarScript] — the small, sandboxed scripting language that powers PulsarOS app backends and runs identically in the TypeScript interpreter, the Go VM, and WebAssembly in the browser.

This guide teaches the #strong[mental models and everyday idioms] step by step before you dive into the dry #text(fill: accent)[Language Reference Manual].

#v(4pt)

== 1. Five Mental Models to Know First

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

== 2. Install & Run "Hello, World!"

=== Option A: Bun + Go VM (full developer setup)

#raw("bun install\nbun run repl", lang: "bash", block: true)

Save #raw("hello.puls"):

#raw("var name = \"Pulsar\";\nprint(`Hello, ${name}!`);", lang: "js", block: true)

Compile to Bytecode v4 JSON and run it on the Go VM:

#raw("bun run compile -- -g hello.puls hello.json\ncd vm && go run ./cmd/vmrun ../hello.json", lang: "bash", block: true)

=== Option B: Standalone #raw("pulsarc") CLI (no Bun required)

#raw("cd vm && go run ./cmd/pulsarc run ../hello.puls", lang: "bash", block: true)

#v(4pt)

== 3. Tutorial 1: Variables, Strings, Functions & Closures

Use #raw("var") for bindings that change and #raw("const") for bindings that should stay fixed. Template literals use backticks with #raw("${...}") interpolation, and functions are first-class values that capture enclosing variables as closures:

#raw("const taxRate = 0.08;\n\nfunction makeCounter(start) {\n  var count = start;\n  return function(step) {\n    count += step;\n    return count;\n  };\n}\n\nvar inc = makeCounter(10);\nprint(`first: ${inc(1)}`);\nprint(`second: ${inc(4)}`);\n\nvar subtotal = 100;\nvar total = subtotal + subtotal * taxRate;\nprint(`Total: $${round(total * 100) / 100}`);", lang: "js", block: true)

#v(4pt)

== 4. Tutorial 2: Arrays, Objects & Value Semantics

Work with collections using #raw("for...of"), higher-order helpers (#raw("arrayMap"), #raw("arrayFilter"), #raw("arrayReduce"), #raw("arraySort")), and copy-on-write assignment statements:

#raw("var tasks = [\n  {title: \"Write spec\", done: true, points: 3},\n  {title: \"Build VM\", done: false, points: 8},\n  {title: \"Add docs\", done: false, points: 5}\n];\n\n// Keep an immutable snapshot before modifying `tasks`.\nvar snapshot = tasks;\ntasks[len(tasks)] = {title: \"Ship v1.3\", done: false, points: 2};\n\nprint(`snapshot len: ${len(snapshot)}`);\nprint(`tasks len: ${len(tasks)}`);\n\nvar open = arrayFilter(tasks, function(t) {\n  return !t.done;\n});\n\nvar sorted = arraySort(open, function(a, b) {\n  return b.points - a.points;\n});\n\nvar labels = arrayMap(sorted, function(t) {\n  return `${t.title} (${t.points}pt)`;\n});\n\nvar totalPoints = arrayReduce(open, function(sum, t) {\n  return sum + t.points;\n}, 0);\n\nprint(`Open tasks:\\n${arrayJoin(labels, \"\\n\")}`);\nprint(`Total remaining points: ${totalPoints}`);", lang: "js", block: true)

Notice how #raw("snapshot") still has length #raw("3") even after appending to #raw("tasks"). Because arrays and objects are values, sharing snapshots between functions is always safe.

#v(4pt)

== 5. Tutorial 3: Safe Parsing & Error Handling

Prefer safe parsing functions (#raw("parseInt"), #raw("parseFloat"), #raw("toNumberOr")) for untrusted text, and reserve #raw("try")/#raw("catch") for unexpected runtime failures. Caught errors expose #raw("{kind, line, message, stack}"):

#raw("function parsePort(raw) {\n  var port = parseInt(raw, 10);\n  if (port == nil || port < 1 || port > 65535) {\n    return toNumberOr(raw, 8080);\n  }\n  return port;\n}\n\nprint(parsePort(\"3000\"));\nprint(parsePort(\"12px\"));\nprint(parsePort(\"invalid\"));\n\nfunction divideSafe(a, b) {\n  try {\n    return a / b;\n  } catch (e) {\n    print(`error kind=${e.kind} line=${e.line} frames=${len(e.stack)}`);\n    return nil;\n  }\n}\n\nprint(divideSafe(10, 2));\nprint(divideSafe(10, 0));", lang: "js", block: true)

Tip: Never branch on #raw("e.message") text — it can differ between the TypeScript interpreter and Go VM. Branch on your own return values or #raw("e.kind").

#v(4pt)

== 6. Tutorial 4: Modules & Decorators

Split reusable helpers into separate #raw(".puls") files using #raw("import")/#raw("export"), and use decorators from #raw("\"pulsar:decorators\"") (or the built-in #raw("@handler") / #raw("@on")) to wire entry points cleanly:

#raw("// math_utils.puls\nexport function clampPercent(n) {\n  return clamp(round(n), 0, 100);\n}", lang: "js", block: true)

#raw("// app.puls\nimport { clampPercent } from \"./math_utils.puls\";\nimport { handler, memoize } from \"pulsar:decorators\";\n\n@handler(\"normalizeScore\")\n@memoize(64)\nfunction normalizeScore(raw) {\n  return clampPercent(raw);\n}", lang: "js", block: true)

When compiling #raw("app.puls"), #raw("compile.ts") automatically links #raw("math_utils.puls") and the virtual #raw("\"pulsar:decorators\"") module into a single self-contained bytecode file.

#v(4pt)

== 7. Tutorial 5: Step Through Code with the Debugger

Compile with #strong[#raw("-g")] so the bytecode includes source line numbers and local variable names:

#raw("bun run compile -- -g -s hello.puls hello.json\ncd vm && go run ./cmd/vmrun -debug ../hello.json", lang: "bash", block: true)

Inside the interactive debugger you can set line breakpoints, inspect frames/locals/globals, and step (#raw("in"), #raw("over"), #raw("out"), #raw("step")). To try debugging visually with zero setup, open the Browser Script Studio (#raw("bun run site")) and click #strong[Debug].

#v(4pt)

== 8. Where to Go Next

- #strong[#text(fill: accent)[Build Your First PulsarOS App: Disk Peek]] — Full end-to-end app with #raw("AppManifest.json"), UI SDK, linter, and WASM testing.
- #strong[#text(fill: accent)[Decorators Guide]] — Deep dive into #raw("@handler"), #raw("@on"), #raw("\"pulsar:decorators\""), and custom decorator libraries.
- #strong[#text(fill: accent)[Standard Library & API Docs]] — Complete catalog of all 100 built-in/host functions, decorator exports, and Go/TS embedding APIs.
- #strong[#text(fill: accent)[Tooling & Ecosystem Guide]] — Compiler, formatter, linter, LSP, VS Code extension, and CI workflows.
- #strong[#text(fill: accent)[Language Reference Manual]] — Exact grammar, semantics, edge cases, and Bytecode v4 spec.


#part-divider(label: "Part II", title: "Language Reference Manual", subtitle: "Lexical rules, EBNF grammar, types, primitives, side effects, Bytecode v4, and VM hooks.")
= Part II: Language Reference Manual

#strong[Version:] PulsarScript v1.3 (#raw("SPEC.md") v1.0, Bytecode v4) #strong[Scope:] This manual is strictly normative. It catalogs PulsarScript's lexical rules, grammar, type system, primitive semantics, side effects, scoping, error model, limits, bytecode format, and runtime extension contracts so compiler authors, VM implementers, and experienced developers agree on exact behavior.

New to PulsarScript? Start with the #text(fill: accent)[Getting-Started Guide & Tutorials] and #text(fill: accent)[First-App Guide] before reading this specification.

#v(4pt)

== 1. Authority & Runtimes

- #strong[Executable specification:] #text(fill: accent)[#raw("SPEC.md")] defines the language contract; the conformance suite in #raw("tests/conformance/") (312+ #raw(".puls") / #raw(".expected") cases) is its executable truth. Every language rule change updates both #raw("SPEC.md") and #raw("tests/conformance/").
- #strong[Host/built-in registry:] #text(fill: accent)[#raw("vm/hostapi.json")] is the single source of truth for all 100 callable functions (80 #raw("core") + 20 #raw("host")).
- #strong[Runtimes covered:]

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Runtime], [Implementation], [Role]),
  [#raw("vm")],
  [#raw("compile.ts") (or #raw("pulsarc")) → Bytecode JSON → Go VM (#raw("vm/"), #raw("vm/cmd/vmrun"), #raw("pulsaros-api"))],
  [Production runtime; executes PulsarOS app backend scripts and WASM sandbox],
  [#raw("interp")],
  [#raw("Lexer") → #raw("Parser") → #raw("SemanticAnalyzer") → #raw("Interpreter") (#raw("repl.ts"), #raw("host.ts"))],
  [Development runtime (REPL, TypeScript embedding)],
)

#v(4pt)

== 2. Lexical Structure

=== 2.1 Source Encoding & File Extensions

- Source files are #strong[UTF-8] and read as a complete unit.
- Canonical source extension: #strong[#raw(".puls")] (#raw(".poo") is deprecated and compiles with a warning).
- Compiled app package extension: #strong[#raw(".pulsar")] (#raw(".app") is legacy and still read).
- Decompiled bytecode extension: #strong[#raw(".puls.decomp")] (MIME type #raw("text/x-pulsarscript-decomp; charset=utf-8")).

=== 2.2 Whitespace, Line Tracking & Comments

- Space (#raw(" ")), tab (#raw("\\t")), carriage return (#raw("\\r")), and newline (#raw("\\n")) separate tokens.
- Newlines advance the 1-based line counter tracked in diagnostics and bytecode #raw("lineMap").
- Single-line comments start with #raw("//") and extend to end of line.
- Block comments use #raw("/* ... */") and #strong[do not nest]. An unterminated block comment is a lexical error.

=== 2.3 Keywords & Contextual Identifiers

Reserved keywords (cannot be used as identifiers):

#raw("var       const     function  return    if        else\nwhile     for       break     continue  print     try\ncatch     true      false     nil       import    export", block: true)

Contextual identifiers (special only in specific syntactic positions; valid identifiers everywhere else):

- #raw("of") — in #raw("for (var x of expr)") / #raw("for (const x of expr)")
- #raw("from") — in #raw("import { ... } from \"specifier\";")
- #raw("as") — in #raw("import { a as b }") / #raw("export { a as b }")

=== 2.4 Identifiers

An identifier begins with an ASCII letter (#raw("A-Z"), #raw("a-z")) or #raw("_"), followed by zero or more ASCII letters, digits (#raw("0-9")), or #raw("_"). Identifiers are case-sensitive.

=== 2.5 Numeric Literals

All numbers are IEEE-754 double-precision floating-point values (#raw("float64")).

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Form], [Examples], [Notes]),
  [Decimal integer],
  [#raw("0"), #raw("42"), #raw("1000")],
  [No leading-zero octal syntax],
  [Decimal fraction],
  [#raw("3.25"), #raw("0.5"), #raw(".5")],
  [Trailing dot (#raw("1.")) is #strong[not] a number (lexes as #raw("1") then #raw("."))],
  [Scientific notation],
  [#raw("1e3"), #raw("1.5e-2"), #raw("1E+4")],
  [Optional #raw("+") or #raw("-") in exponent],
  [Hexadecimal integer],
  [#raw("0xff"), #raw("0x10AB")],
  [Prefix #raw("0x") / #raw("0X") followed by hex digits],
)

Unsupported forms (lexical/parse errors): octal literals (#raw("0o77")), binary literals (#raw("0b101")), numeric separators (#raw("1_000")).

=== 2.6 String & Template Literals

- #strong[Double-quoted strings] #raw("\"...\"") and #strong[backtick template literals] #raw("`...`") may span multiple lines.
- #strong[Supported escape sequences in both forms:]
  - #raw("\\n") (U+000A), #raw("\\t") (U+0009), #raw("\\r") (U+000D), #raw("\\\\") (backslash), #raw("\\\"") (double quote)
  - #raw("\\u{X...}") — 1 to 6 hex digits encoding a valid Unicode scalar value #raw("0x0..0x10FFFF"), excluding UTF-16 surrogates (#raw("0xD800..0xDFFF")).
- #strong[Additional template literal escapes:] #raw("\\`") (backtick) and #raw("\\$") (literal #raw("$") before #raw("{")). A bare #raw("$") not followed by #raw("{") needs no escape.
- #strong[Invalid escapes:] Any other escape sequence (such as #raw("\\q"), #raw("\\'"), #raw("\\$") inside #raw("\"...\""), or #raw("\\`") inside #raw("\"...\"")) is a lexical error.
- #strong[Interpolation:] #raw("${expr}") inside template literals accepts arbitrary expressions (including nested templates and object literals). Parts are evaluated strictly left-to-right and concatenated using canonical stringification (§4.3).
- #strong[Not supported:] Single-quoted string literals (#raw("'...'")) and tagged templates.
- Unterminated strings, template literals, or Unicode escapes are lexical errors.

=== 2.7 Operators & Punctuation

#raw("+   -   *   /   %   !   =   +=  -=  *=  /=  %=\n==  !=  <   <=  >   >=  &&  ||  ?   :\n(   )   {   }   [   ]   .   ... ,   ;   @", block: true)

There is no #raw("++"), #raw("--"), #raw("switch"), #raw("do...while"), #raw("let"), or arrow-function #raw("=>") syntax. Any unrecognized character produces a lexical error (#raw("Unexpected character")).

#v(4pt)

== 3. Formal Grammar Summary (EBNF)

#raw("program        = { import_decl | export_decl | statement } EOF ;\n\nimport_decl    = \"import\" \"{\" import_list \"}\" \"from\" STRING \";\" ;\nimport_list    = import_spec { \",\" import_spec } [ \",\" ] ;\nimport_spec    = IDENT [ \"as\" IDENT ] ;\n\nexport_decl    = \"export\" ( var_decl | const_decl | func_decl | \"{\" export_list \"}\" \";\" ) ;\nexport_list    = export_spec { \",\" export_spec } [ \",\" ] ;\nexport_spec    = IDENT [ \"as\" IDENT ] ;\n\nstatement      = var_decl | const_decl | func_decl\n               | if_stmt | while_stmt | for_stmt | for_of_stmt\n               | return_stmt | break_stmt | continue_stmt\n               | print_stmt | try_stmt | block | expr_stmt ;\n\nvar_decl       = \"var\" IDENT [ \"=\" expr ] \";\" ;\nconst_decl     = \"const\" IDENT \"=\" expr \";\" ;\nfunc_decl      = { decorator } \"function\" IDENT \"(\" [ param_list ] \")\" block ;\nparam_list     = IDENT { \",\" IDENT } [ \",\" \"...\" IDENT ]\n               | \"...\" IDENT ;\ndecorator      = \"@\" postfix_expr ;   (* @ident, @a.b, @f(args), @f(a)(b), @(expr) *)\n\nblock          = \"{\" { statement } \"}\" ;\nif_stmt        = \"if\" \"(\" expr \")\" statement [ \"else\" statement ] ;\nwhile_stmt     = \"while\" \"(\" expr \")\" statement ;\nfor_stmt       = \"for\" \"(\" ( var_decl | expr_stmt | \";\" ) [ expr ] \";\" [ expr ] \")\" statement ;\nfor_of_stmt    = \"for\" \"(\" ( \"var\" | \"const\" ) IDENT \"of\" expr \")\" statement ;\nreturn_stmt    = \"return\" [ expr ] \";\" ;\nbreak_stmt     = \"break\" \";\" ;\ncontinue_stmt  = \"continue\" \";\" ;\nprint_stmt     = \"print\" \"(\" expr \")\" \";\" ;\ntry_stmt       = \"try\" block \"catch\" [ \"(\" IDENT \")\" ] block ;\nexpr_stmt      = expr \";\" ;", block: true)

=== 3.1 Statement Terminators

Statements end with #raw(";") #strong[except] block statements (#raw("{ ... }")), #raw("if"), #raw("while"), #raw("for"), #raw("function"), and #raw("try").

=== 3.2 Operator Precedence & Associativity (Lowest to Highest)

#doc-table(
  columns: (1.1fr, 1.2fr, 0.9fr, 2.1fr),
  headers: ([Precedence], [Operators], [Associativity], [Notes]),
  [1],
  [#raw("=") #raw("+=") #raw("-=") #raw("*=") #raw("/=") #raw("%=")],
  [right],
  [Element/property assignment is statement-only (§5.4)],
  [2],
  [#raw("? :")],
  [right],
  [Evaluates only the chosen branch],
  [3],
  [#raw("||")],
  [left],
  [Short-circuits; always returns boolean],
  [4],
  [#raw("&&")],
  [left],
  [Short-circuits; always returns boolean],
  [5],
  [#raw("==") #raw("!=")],
  [left],
  [No coercion; structural equality for containers],
  [6],
  [#raw("<") #raw("<=") #raw(">") #raw(">=")],
  [left],
  [Numbers or code-point strings only],
  [7],
  [#raw("+") #raw("-")],
  [left],
  [#raw("+") concatenates when either operand is a string],
  [8],
  [#raw("*") #raw("/") #raw("%")],
  [left],
  [Division/modulo by zero is a runtime error],
  [9],
  [#raw("!") #raw("-")],
  [right],
  [Unary logical negation and numeric negation],
  [10],
  [#raw("f(args)") #raw("x[k]") #raw("o.key")],
  [left],
  [Calls (max 255 args), indexing, member lookup],
  [11],
  [literals, templates, #raw("function(...) { ... }"), #raw("IDENT"), #raw("( expr )"), #raw("[ ... ]"), #raw("{ ... }")],
  [—],
  [Primary expressions],
)

#v(4pt)

== 4. Type System, Primitives & Representation

=== 4.1 Runtime Types

#doc-table(
  columns: (1.1fr, 1.2fr, 0.9fr, 2.1fr),
  headers: ([Type], [Example Literal], [#raw("typeOf(v)")], [Representation & Semantics]),
  [#raw("number")],
  [#raw("42"), #raw("3.25"), #raw("0xff")],
  [#raw("\"number\"")],
  [IEEE-754 binary64 (#raw("float64")). Includes #raw("NaN"), #raw("Infinity"), #raw("-Infinity"), #raw("-0").],
  [#raw("string")],
  [#raw("\"hello\""), #raw("`hi ${x}`")],
  [#raw("\"string\"")],
  [Immutable UTF-8 text. Indexing and string lengths count #strong[Unicode code points].],
  [#raw("boolean")],
  [#raw("true"), #raw("false")],
  [#raw("\"boolean\"")],
  [Logical truth values.],
  [#raw("nil")],
  [#raw("nil")],
  [#raw("\"nil\"")],
  [Absence of value. Uninitialized #raw("var")s and functions without #raw("return") yield #raw("nil").],
  [#raw("array")],
  [#raw("[1, \"a\", true]")],
  [#raw("\"array\"")],
  [Ordered sequence of heterogeneous values. Immutable value semantics (D15).],
  [#raw("object")],
  [#raw("{a: 1, b: \"x\"}")],
  [#raw("\"object\"")],
  [Map of string keys to arbitrary values. Duplicate literal keys keep the last value.],
  [#raw("function")],
  [#raw("function(x) { ... }")],
  [#raw("\"function\"")],
  [First-class declared function or closure capturing lexical upvalues.],
)

Built-in and host functions are #strong[not] first-class values (#raw("typeOf") cannot be applied to them as bare identifiers; use #raw("function") wrappers if passing a callback).

=== 4.2 Truthiness

Only #strong[#raw("nil")] and #strong[#raw("false")] are falsy. Every other value — including #raw("0"), #raw("-0"), #raw("NaN"), #raw("\"\""), #raw("[]"), and #raw("{}") — is #strong[truthy].

=== 4.3 Canonical Stringification

#raw("print(v)"), #raw("string(v)"), #raw("concat(...)"), template interpolation, and string #raw("+") all use one canonical representation:

- #strong[Numbers:] JavaScript #raw("Number.prototype.toString") rules — shortest round-tripping decimal form for #raw("1e-6 <= |x| < 1e21") (e.g., #raw("5"), #raw("3.5"), #raw("0.30000000000000004")), scientific notation outside that range (#raw("1e+21"), #raw("1e-7")), #raw("-0") renders as #raw("\"0\""), and non-finite values render as #raw("\"NaN\""), #raw("\"Infinity\""), #raw("\"-Infinity\"").
- #strong[Booleans:] #raw("\"true\"") or #raw("\"false\"").
- #strong[Nil:] #raw("\"nil\"").
- #strong[Strings:] Unquoted text when printed directly; JSON-escaped quoted strings when nested inside arrays or objects.
- #strong[Arrays:] #raw("\"[e1, e2]\"") separated by #raw("\", \""); empty array is #raw("\"[]\"").
- #strong[Objects:] #raw("\"{k: v}\"") with keys sorted in ascending code-unit order. Identifier keys print bare (#raw("a: 1")); non-identifier keys are JSON-quoted (#raw("\"with space\": 1")). Empty object is #raw("\"{}\"").
- #strong[Functions:] #raw("\"<fn name>\"") or #raw("\"<fn anonymous>\"").

=== 4.4 Value Semantics & Copy-on-Write Persistence (D15)

Arrays and objects strictly obey #strong[value semantics]: no operation mutates an existing array or object observed through another variable.

- Built-ins such as #raw("arrayPush"), #raw("arrayConcat"), #raw("objSet"), and #raw("objDelete") return new values; callers must assign the return value.
- #raw("arrayPop(a)") returns the last element (or #raw("nil")) and leaves #raw("a") unchanged.
- In the Go VM, arrays and objects are backed by Conchon–Filliâtre persistent copy-on-write (CoW) handles so unshared linear updates (#raw("a[len(a)] = v"), #raw("o[k] = v")) run in amortized O(1) time without cloning the entire container, while any prior snapshot remains immutable.

#v(4pt)

== 5. Expressions, Evaluation Order & Side Effects

=== 5.1 Arithmetic

- #raw("+"), #raw("-"), #raw("*"), #raw("/") operate on two numbers with IEEE-754 semantics, except #strong[division by zero is a catchable runtime error].
- #raw("%") computes remainder with the sign of the dividend (#raw("-7 % 3 == -1"), #raw("7.5 % 2 == 1.5")). #strong[Modulo by zero is a catchable runtime error].
- Unary #raw("-") requires a number.
- #strong[#raw("+") concatenation rule (D6):] If either operand of #raw("+") is a string, the other operand is converted via canonical stringification (§4.3) and concatenated. Because #raw("+") is left-associative, #raw("1 + 2 + \"x\"") evaluates to #raw("\"3x\""), while #raw("\"x\" + 1 + 2") evaluates to #raw("\"x12\"").
- Any other arithmetic on non-numbers (e.g., #raw("true + 1"), #raw("-\"1\"")) raises a catchable runtime error.

=== 5.2 Comparison & Equality

- #raw("<"), #raw("<="), #raw(">"), #raw(">=") compare either two #strong[numbers] or two #strong[strings] (lexicographically by Unicode code point, ensuring astral code points like #raw("\"\\u{1F600}\"") sort after #raw("\"\\u{FFFF}\"") identically across Go UTF-8 and JS runtimes). Comparing mixed types (#raw("\"1\" < 2")) or other types raises a catchable runtime error.
- #raw("==") and #raw("!=") perform #strong[no type coercion]: #raw("1 == \"1\"") is #raw("false"), #raw("nil == false") is #raw("false").
- #strong[Arrays and objects] compare structurally and recursively by content (#raw("[1, [2]] == [1, [2]]") is #raw("true"); #raw("{a: 1, b: 2} == {b: 2, a: 1}") is #raw("true")).
- #strong[Functions/closures] compare by identity.

=== 5.3 Logical Operators & Ternary

- #raw("!x") returns #raw("true") iff #raw("x") is falsy.
- #raw("a && b") and #raw("a || b") #strong[short-circuit] and always yield a #raw("boolean") (#raw("true") or #raw("false")), never one of their operand values (D16).
- #raw("cond ? thenExpr : elseExpr") evaluates #raw("cond"), then evaluates #strong[only] the selected branch.

=== 5.4 Assignment & Compound Assignment

- Simple assignment #raw("name = expr") requires #raw("name") to be declared, mutable (not #raw("const"), not a function declaration, not an import), and evaluates to the assigned value (#raw("a = b = 5") is valid).
- Compound assignment #raw("x op= e") (for #raw("+ - * / %")) evaluates equivalently to #raw("x = x op e").
- #strong[Element and property assignment] (#raw("a[i] = v"), #raw("o.key = v"), #raw("a[i][j] = v"), #raw("o.list[0] += 1")):
  - The root target must be a mutable variable (#raw("f()[0] = 1") is a compile-time error).
  - It is permitted only as a #strong[statement] (expression statement or #raw("for") increment), never nested inside a value expression (#raw("x = (a[0] = 1)") is a compile-time error).
  - Keys/indices in nested writes are evaluated once from outer to inner.
  - Writing to an array at index #raw("len(a)") appends; any index outside #raw("0..len(a)") or non-integer index raises a runtime error.
  - Assigning into a string raises a runtime error.
  - Updating a nested element replaces the root variable's copy without mutating any other variable referencing the old container.

=== 5.5 Indexing & Member Access

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Container #raw("x")], [Key #raw("k")], [Result]),
  [#raw("array")],
  [integer number],
  [Element at #raw("k"); out-of-bounds (#raw("< 0") or #raw(">= len(x)")) is a runtime error],
  [#raw("string")],
  [integer number],
  [Single Unicode code-point string at #raw("k"); out-of-bounds is a runtime error],
  [#raw("object")],
  [string],
  [Property value, or #raw("nil") if key does not exist],
)

#raw("o.key") is syntactic sugar for #raw("o[\"key\"]") on objects only. Indexing #raw("nil"), numbers, booleans, or functions, or using a non-integer array/string index or non-string object key, raises a catchable runtime error.

=== 5.6 Calls & Compile-Time Resolution

- Maximum #strong[255] positional arguments per call (including #raw("callApply")).
- Calls are resolved at compile time (D3): calling an undeclared name or passing the wrong argument count to a built-in/host call fails compilation.
- Precedence for name lookup: local/parameter variable → enclosing upvalue → global variable → user function declaration → built-in/host registry.
- Top-level function declarations are #strong[hoisted] across the entire file (D2).
- Function expressions and closures may be called through any expression (#raw("fns[0](x)"), #raw("handlers.save(x)")).

#v(4pt)

== 6. Scope, Closures, Decorators & Modules

=== 6.1 Lexical Scoping & #raw("const")

- Every #raw("{ ... }") block, function body, #raw("try") block, and #raw("for") loop opens a new lexical scope.
- Redeclaring the same identifier in the same scope is a compile-time error.
- Inner declarations shadow outer declarations (linters flag shadowing with #raw("no-shadow")).
- Top-level #raw("var") / #raw("const") declarations outside any block, function, or #raw("try") are #strong[globals] (D1). Functions may read/write globals declared anywhere in the file; top-level code must declare globals before referencing them.
- #raw("const") requires an initializer and forbids reassignment as well as element/property writes (#raw("const a = [1]; a[0] = 2;") is a compile-time error).

=== 6.2 Closures & Upvalues

- Nested #raw("function") declarations and anonymous/named #raw("function(...) { ... }") expressions capture enclosing locals as Lua-style shared #strong[upvalues].
- Upvalues are closed automatically when blocks, loops, functions, or #raw("try") blocks exit or unwind.
- #raw("for...of") creates a fresh per-iteration binding so closures created inside the loop capture distinct values.
- Named function expressions bind their name inside their own body only (enabling recursion without polluting the outer scope).

=== 6.3 Decorators

- Decorators precede #raw("function") declarations (top-level, nested, or #raw("export")ed).
- Multiple decorator expressions are evaluated #strong[top-to-bottom] and applied #strong[bottom-to-top] (innermost decorator wraps first).
- A decorator receives #raw("(fn)") or #raw("(fn, ctx)") where #raw("ctx") is:

#raw("{\n  __pulsarDecoratorContext: true,\n  kind: \"function\",\n  name: string,\n  params: string[],\n  restParam: string | nil,\n  arity: number,\n  variadic: boolean\n}", block: true)

- Returning #raw("nil") from a decorator preserves the original #raw("fn"). Decorated bindings are immutable.
- Core built-in decorators available without import (unless shadowed): #raw("@handler") / #raw("@handler(name)"), #raw("@on(event)"), #raw("@deprecated") / #raw("@deprecated(message)").

=== 6.4 Build-Time Modules (#raw("import") / #raw("export"))

- #raw("import") and #raw("export") are allowed only at module top level.
- Modules are resolved and linked at compile time by #raw("Linker.ts") into a single bytecode chunk.
- Dependencies execute once in topological post-order before the entry module.
- Import cycles, missing files, missing exports, and assigning to imported bindings are compile-time errors.
- Multi-file #raw("sources") and #raw("fileMap") metadata preserve original filenames and line numbers inside runtime stack traces.

#v(4pt)

== 7. Error Model, Limits & Execution Semantics

=== 7.1 Error Categories

#doc-table(
  columns: (1.1fr, 1.2fr, 0.9fr, 2.1fr),
  headers: ([Kind], [Phase], [Catchable?], [Behavior]),
  [Lexical],
  [Lexer],
  [No],
  [Compilation fails (unexpected char, unterminated string/comment/Unicode escape)],
  [Syntax],
  [Parser],
  [No],
  [Compilation fails; parser recovers to report multiple syntax errors in one pass (D13)],
  [Semantic],
  [SemanticAnalyzer],
  [No],
  [Compilation fails (undefined/duplicate var, unknown function, wrong arity, unreachable code, #raw("break")/#raw("continue") outside loop, import cycles)],
  [Runtime],
  [VM / Interpreter],
  [Yes (unless listed below)],
  [Unwinds call frames to nearest #raw("try { ... } catch (e) { ... }")],
)

=== 7.2 Caught Error Object (D7)

Inside #raw("catch (e)"):

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Field], [Type], [Description]),
  [#raw("kind")],
  [#raw("string")],
  [#raw("\"runtime\"")],
  [#raw("line")],
  [#raw("number | nil")],
  [1-based source line of the failing instruction (D18), or #raw("nil") if no line map],
  [#raw("message")],
  [#raw("string")],
  [Human-readable error message (text differs between runtimes; do not branch on it)],
  [#raw("stack")],
  [#raw("array")],
  [Innermost-first call frame strings (e.g., #raw("[\"inner (util.puls:2)\", \"<script> (main.puls:6)\"]"))],
)

#raw("return") inside a #raw("try") block exits the enclosing function cleanly without triggering #raw("catch") and pops any stale exception handlers (D19).

=== 7.3 Catchable vs. Uncatchable Conditions

#doc-table(
  columns: (1.4fr, 2.6fr),
  headers: ([Condition], [Catchable?]),
  [Type error, division/modulo by zero, out-of-bounds index],
  [Yes],
  [Unknown host call at runtime, denied capability, #raw("assert()") failure],
  [Yes],
  [Call stack overflow (#raw("MaxCallDepth")), value stack overflow (#raw("MaxStackDepth"))],
  [Yes],
  [Error returned by host when resuming an async suspension],
  [Yes],
  [Step budget exceeded (#raw("ErrStepBudgetExceeded"))],
  [#strong[No]],
  [Time budget exceeded (#raw("ErrTimeBudgetExceeded"))],
  [#strong[No]],
  [Memory / heap / string / collection limit exceeded (#raw("ErrMemoryLimit"))],
  [#strong[No]],
  [Yield (#raw("ErrYielded") / #raw("sleep")) and async suspension (#raw("ErrSuspended"))],
  [#strong[No]],
)

=== 7.4 Resource Limits

#doc-table(
  columns: (1.1fr, 1.2fr, 0.9fr, 2.1fr),
  headers: ([Limit], [#raw("DefaultVMConfig") (#raw("vmrun")/REPL)], [#raw("RPCVMConfig") (Go VM)], [#raw("ServiceVMConfig") (Go VM)]),
  [#raw("MaxCallDepth")],
  [#raw("256")],
  [#raw("256")],
  [#raw("256")],
  [#raw("MaxStackDepth")],
  [#raw("1024")],
  [#raw("1024")],
  [#raw("1024")],
  [#raw("MaxSteps")],
  [#raw("10,000,000")],
  [#raw("250,000")],
  [#raw("10,000,000")],
  [#raw("MaxDuration")],
  [#raw("10 s")],
  [#raw("1.5 s")],
  [#raw("10 s")],
  [#raw("MaxStringBytes")],
  [#raw("16 MiB")],
  [#raw("1 MiB")],
  [#raw("4 MiB")],
  [#raw("MaxCollectionLen")],
  [#raw("1,000,000")],
  [#raw("100,000")],
  [#raw("100,000")],
  [#raw("MaxHeapCount")],
  [#raw("1,000,000")],
  [#raw("250,000")],
  [#raw("500,000")],
  [#raw("MaxMemoryBytes")],
  [#raw("256 MiB")],
  [#raw("16 MiB")],
  [#raw("64 MiB")],
)

Note: Callbacks invoked synchronously inside #raw("arrayMap"), #raw("arrayFilter"), #raw("arrayReduce"), #raw("arrayFind"), and #raw("arraySort") share the caller's step, time, and memory budgets and #strong[cannot] yield, sleep, or suspend.

#v(4pt)

== 8. Bytecode v4, #raw(".puls.decomp") & Runtime Hooks

=== 8.1 Bytecode JSON Format (Version 4)

#raw("{\n  \"format\": \"pulsarscript-bytecode\",\n  \"version\": 4,\n  \"compiler\": \"pulsarscript 1.3.0\",\n  \"sourceHash\": \"sha256:...\",\n  \"constants\": [],\n  \"code\": [],\n  \"functions\": [\n    {\n      \"name\": \"main\",\n      \"address\": 0,\n      \"arity\": 0,\n      \"locals\": 0,\n      \"variadic\": false,\n      \"upvalues\": [],\n      \"selfSlot\": null,\n      \"localNames\": []\n    }\n  ],\n  \"lineMap\": [],\n  \"sources\": [],\n  \"fileMap\": []\n}", lang: "json", block: true)

- #strong[53 opcodes (#raw("0..52")):] defined identically in #raw("Bytecode.ts") and #raw("vm/vm.go") (verified by #raw("vm/opcodes_test.go")).
- #strong[Operand counts:]
  - #raw("2") operands: #raw("CALL") (addr, argc), #raw("HOST_CALL") (constIdx, argc)
  - #raw("1") operand: #raw("CONST"), #raw("DEFINE_GLOBAL"), #raw("GET_GLOBAL"), #raw("SET_GLOBAL"), #raw("GET_LOCAL"), #raw("SET_LOCAL"), #raw("JUMP"), #raw("JUMP_IF_FALSE"), #raw("ENTER_BLOCK"), #raw("EXIT_BLOCK"), #raw("TRY_PUSH"), #raw("NEW_ARRAY"), #raw("NEW_OBJECT"), #raw("INDEX_GET"), #raw("INDEX_SET"), #raw("FUNC"), #raw("CALL_VALUE"), #raw("CLOSURE"), #raw("GET_UPVALUE"), #raw("SET_UPVALUE"), #raw("CLOSE_UPVALUE")
  - #raw("0") operands: all remaining opcodes (including #raw("CALL_APPLY"), #raw("RETURN"), #raw("HALT"), #raw("YIELD"), #raw("SLEEP"), #raw("EMIT_EVENT"), #raw("POLL_EVENT"))
- #strong[Compatibility:] The Go VM loads versions #strong[0 through 4] and rejects unknown/future format versions. Load-time #raw("VerifyModule") validates every opcode, operand count, function target, upvalue index, and #raw("HOST_CALL") registry entry/arity before execution.

=== 8.2 #raw(".puls.decomp") Decompiled Format

Generated by #raw("vm.DisassembleStructured(mod)") and #raw("vm.FormatDecomp(meta, d)") directly from compiled bytecode (no original #raw(".puls") source required):

#raw("// @format pulsarscript-decomp/1\n// @app MyApp\n// @version 1.0.0\n// @bytecodeHash sha256:...\n// @compiler pulsarscript 1.3.0\n\n// @constants\n//   [0] (string) registerHandler\n\n// @fn formatResult addr=12 end=24 arity=1 locals=2 retIPs=[20,23] exported=true\nfn formatResult(v) {\n  // 0012: GET_LOCAL 0 ; v\n  ...\n  // 0020: RETURN\n  return v;\n}", block: true)

Each function header records exact bytecode #raw("addr"), #raw("end"), #raw("arity"), #raw("locals"), and #raw("retIPs") (#raw("OpReturn") offsets).

=== 8.3 VM Function Hook Semantics

#raw("vm.AddHook(FunctionHook)") attaches deterministic runtime interceptions keyed by function start address:

#doc-table(
  columns: (1.2fr, 1.3fr, 2.5fr),
  headers: ([Hook Point], [Invocation Timing], [Hook Signature / Behavior]),
  [#raw("before")],
  [Before pushing target frame],
  [Receives #raw("(argsArray)"). If it returns an #raw("array"), replaces call arguments; otherwise keeps original args.],
  [#raw("after")],
  [At #raw("OpReturn") (optionally filtered by #raw("ReturnIP"))],
  [Receives #raw("(returnValue, argsArray)") (or #raw("(returnValue)") if arity is 1). Returns replacement return value.],
  [#raw("replace")],
  [Instead of entering target frame],
  [Receives #raw("(origFn, argsArray)"). Calling #raw("callApply(origFn, args)") invokes the next hook or unhooked original body with re-entrancy guards so hooks never loop infinitely.],
)

- Hooks execute under the #strong[exact same] #raw("HostCallbacks") (capability boundaries), step budget, wall-time budget, memory/heap caps, and call-depth limit as the target VM.
- Ordering for the same target and point is deterministic: #raw("(Priority ASC, registrationSeq ASC, ID ASC)").
- When no hooks are registered (#raw("len(vm.hooks) == 0")), #raw("callFunctionValue") and #raw("OpReturn") execute zero extra allocations.


#part-divider(label: "Part III", title: "Standard Library & API Documentation", subtitle: "All 80 core built-ins, 20 host APIs, pulsar:decorators exports, and Go/TS embedding APIs.")
= Part III: Standard Library & API Documentation

This document catalogs every callable built-in, host API, #raw("\"pulsar:decorators\"") export, and embedding API in #strong[PulsarScript v1.3] (#raw("vm/hostapi.json") v2).

#v(4pt)

== 1. Overview & Validation Layers

Every built-in and host function is registered in #text(fill: accent)[#raw("vm/hostapi.json")] and enforced in three layers:

#enum.item(1)[#strong[Compile time (#raw("SemanticAnalyzer")):] Unknown function names and wrong argument counts fail compilation immediately. Deprecated entries emit compile warnings.]
#enum.item(2)[#strong[Load time (#raw("vm.VerifyModule")):] Rejects bytecode containing unknown #raw("HOST_CALL") names or invalid argument counts before any instruction executes.]
#enum.item(3)[#strong[Call time (#raw("Interpreter") / Go VM):] Checks runtime parameter types. Wrong types raise a catchable runtime error.]

#strong[General conventions:]

- #strong[String indices and lengths] (#raw("len"), #raw("indexOf"), #raw("lastIndexOf"), #raw("substr"), #raw("padStart"), #raw("padEnd"), #raw("charCodeAt")) count #strong[Unicode code points], not UTF-8 bytes or UTF-16 code units.
- #strong[Value semantics:] Collection functions always return new arrays/objects without mutating inputs.
- #strong[Core vs. Host:] All 80 #raw("core") functions run inside every VM with no host privileges. All 20 #raw("host") functions delegate to the embedding host and require their declared capability scope.

#v(4pt)

== 2. Core Standard Library (80 Functions)

=== 2.1 Types & Coercion

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Errors]),
  [#raw("typeOf(value)")],
  [#raw("value: any")],
  [#raw("string")],
  [Returns #raw("\"nil\""), #raw("\"number\""), #raw("\"string\""), #raw("\"boolean\""), #raw("\"array\""), #raw("\"object\""), or #raw("\"function\"").],
  [#raw("string(value)")],
  [#raw("value: any")],
  [#raw("string")],
  [Canonical printed representation (§4.3 of Language Reference).],
  [#raw("number(value)")],
  [#raw("value: any")],
  [#raw("number | nil")],
  [Numbers unchanged; #raw("true")→#raw("1"), #raw("false")→#raw("0"); decimal/exponent strings parsed strictly; anything else returns #raw("nil").],
  [#raw("concat(...parts)")],
  [#raw("parts: any") (variadic)],
  [#raw("string")],
  [Joins #raw("string(part)") for all arguments (#raw("concat()") returns #raw("\"\"")).],
  [#raw("len(value)")],
  [#raw("value: string | array")],
  [#raw("number")],
  [Unicode code-point count for strings, element count for arrays. Throws on other types.],
  [#raw("parseInt(s, base)")],
  [#raw("s: string | number"), #raw("base: number")],
  [#raw("number | nil")],
  [Parses entire string as integer in #raw("base") 2–36 (optional sign & whitespace); returns #raw("nil") if invalid. Throws if #raw("base") is out of range.],
  [#raw("parseFloat(s)")],
  [#raw("s: string | number")],
  [#raw("number | nil")],
  [Parses entire string as decimal number with optional exponent; returns #raw("nil") otherwise.],
  [#raw("toNumberOr(value, fallback)")],
  [#raw("value: any"), #raw("fallback: any")],
  [#raw("any")],
  [Returns #raw("number(value)"), or #raw("fallback") when #raw("number(value)") is #raw("nil").],
)

=== 2.2 Math & Trigonometry

All numeric arguments must be #raw("number"); passing a non-number raises a catchable runtime error.

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Edge Cases]),
  [#raw("abs(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Absolute value.],
  [#raw("floor(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Largest integer #raw("<= n").],
  [#raw("ceil(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Smallest integer #raw(">= n").],
  [#raw("round(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Nearest integer; halves round toward #raw("+Infinity") (#raw("round(-2.5) == -2")).],
  [#raw("sqrt(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Square root; returns #raw("NaN") for negative #raw("n").],
  [#raw("pow(base, exponent)")],
  [#raw("base: number"), #raw("exponent: number")],
  [#raw("number")],
  [#raw("base") raised to #raw("exponent").],
  [#raw("min(a, b)")],
  [#raw("a: number"), #raw("b: number")],
  [#raw("number")],
  [Smaller of #raw("a") and #raw("b").],
  [#raw("max(a, b)")],
  [#raw("a: number"), #raw("b: number")],
  [#raw("number")],
  [Larger of #raw("a") and #raw("b").],
  [#raw("clamp(n, lo, hi)")],
  [#raw("n: number"), #raw("lo: number"), #raw("hi: number")],
  [#raw("number")],
  [#raw("min(max(n, lo), hi)").],
  [#raw("isInteger(value)")],
  [#raw("value: any")],
  [#raw("boolean")],
  [#raw("true") for finite numbers with no fractional part; #raw("false") otherwise.],
  [#raw("isFinite(value)")],
  [#raw("value: any")],
  [#raw("boolean")],
  [#raw("true") for numbers other than #raw("NaN") and #raw("±Infinity"); #raw("false") otherwise.],
  [#raw("sin(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Sine of #raw("n") (radians).],
  [#raw("cos(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Cosine of #raw("n") (radians).],
  [#raw("tan(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Tangent of #raw("n") (radians).],
  [#raw("atan2(y, x)")],
  [#raw("y: number"), #raw("x: number")],
  [#raw("number")],
  [Two-argument arctangent of #raw("y / x") (radians).],
  [#raw("log(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Natural logarithm (#raw("NaN") for #raw("< 0"), #raw("-Infinity") for #raw("0")).],
  [#raw("log10(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [Base-10 logarithm.],
  [#raw("exp(n)")],
  [#raw("n: number")],
  [#raw("number")],
  [#raw("e^n").],
  [#raw("mathPi()")],
  [—],
  [#raw("number")],
  [π (#raw("3.141592653589793")).],
  [#raw("mathE()")],
  [—],
  [#raw("number")],
  [Euler's number #raw("e") (#raw("2.718281828459045")).],
)

=== 2.3 Strings & Unicode

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Errors]),
  [#raw("toUpper(s)")],
  [#raw("s: string")],
  [#raw("string")],
  [Unicode simple uppercase mapping (multi-char expansions like #raw("ß") may vary between runtimes).],
  [#raw("toLower(s)")],
  [#raw("s: string")],
  [#raw("string")],
  [Unicode simple lowercase mapping.],
  [#raw("trim(s)")],
  [#raw("s: string")],
  [#raw("string")],
  [Removes leading and trailing whitespace.],
  [#raw("indexOf(s, sub, start?)")],
  [#raw("s: string"), #raw("sub: string"), #raw("start?: number")],
  [#raw("number")],
  [Code-point index of first #raw("sub") at or after #raw("start") (default #raw("0")), or #raw("-1").],
  [#raw("lastIndexOf(s, sub, start?)")],
  [#raw("s: string"), #raw("sub: string"), #raw("start?: number")],
  [#raw("number")],
  [Code-point index of last #raw("sub") at or before #raw("start") (default end), or #raw("-1").],
  [#raw("split(s, sep)")],
  [#raw("s: string"), #raw("sep: string")],
  [#raw("array")],
  [Splits #raw("s") by #raw("sep") (into individual code points when #raw("sep == \"\"")).],
  [#raw("replace(s, target, replacement)")],
  [#raw("s: string"), #raw("target: string"), #raw("replacement: string")],
  [#raw("string")],
  [Replaces all non-overlapping occurrences of #raw("target") with #raw("replacement").],
  [#raw("startsWith(s, prefix)")],
  [#raw("s: string"), #raw("prefix: string")],
  [#raw("boolean")],
  [Whether #raw("s") begins with #raw("prefix").],
  [#raw("endsWith(s, suffix)")],
  [#raw("s: string"), #raw("suffix: string")],
  [#raw("boolean")],
  [Whether #raw("s") ends with #raw("suffix").],
  [#raw("repeat(s, count)")],
  [#raw("s: string"), #raw("count: number")],
  [#raw("string")],
  [Repeats #raw("s") #raw("trunc(count)") times. Raises runtime error on negative #raw("count") or memory limit breach.],
  [#raw("padStart(s, length, fill?)")],
  [#raw("s: string"), #raw("length: number"), #raw("fill?: string")],
  [#raw("string")],
  [Pads start with #raw("fill") (default #raw("\" \"")) up to #raw("length") code points.],
  [#raw("padEnd(s, length, fill?)")],
  [#raw("s: string"), #raw("length: number"), #raw("fill?: string")],
  [#raw("string")],
  [Pads end with #raw("fill") (default #raw("\" \"")) up to #raw("length") code points.],
  [#raw("charCodeAt(s, index)")],
  [#raw("s: string"), #raw("index: number")],
  [#raw("number | nil")],
  [Unicode code point at code-point #raw("index"), or #raw("nil") if out of range.],
  [#raw("fromCharCode(code)")],
  [#raw("code: number")],
  [#raw("string")],
  [Single-character string for Unicode scalar value #raw("code"). Throws on invalid/surrogate code points.],
  [#raw("substr(s, start, length)")],
  [#raw("s: string"), #raw("start: number"), #raw("length: number")],
  [#raw("string")],
  [Up to #raw("length") code points from #raw("start") (both truncated toward zero). #strong[Negative #raw("start") or #raw("length") raises a runtime error.]],
)

=== 2.4 Arrays & Higher-Order Functions

Callbacks passed to #raw("arrayMap"), #raw("arrayFilter"), #raw("arrayReduce"), #raw("arrayFind"), and #raw("arraySort") share the caller's step/time/memory budgets. #strong[Yielding, sleeping, or async host suspension inside a callback raises a runtime error.]

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Errors]),
  [#raw("arrayLen(a)")],
  [#raw("a: array")],
  [#raw("number")],
  [Number of elements.],
  [#raw("arrayPush(a, ...values)")],
  [#raw("a: array"), #raw("values: any") (min 1)],
  [#raw("array")],
  [New array with #raw("values") appended.],
  [#raw("arrayPop(a)")],
  [#raw("a: array")],
  [#raw("any")],
  [Last element, or #raw("nil") if empty. Does #strong[not] modify #raw("a").],
  [#raw("arraySlice(a, start, end)")],
  [#raw("a: array"), #raw("start: number"), #raw("end: number")],
  [#raw("array")],
  [Elements #raw("[start, end)") truncated and clamped; returns #raw("[]") when #raw("start > end").],
  [#raw("arrayConcat(a, ...rest)")],
  [#raw("a: array"), #raw("rest: array") (min 1)],
  [#raw("array")],
  [New array joining all input arrays. Throws if any argument is not an array.],
  [#raw("arrayIndexOf(a, value)")],
  [#raw("a: array"), #raw("value: any")],
  [#raw("number")],
  [First index where #raw("el == value") (structural equality), or #raw("-1").],
  [#raw("arrayJoin(a, sep?)")],
  [#raw("a: array"), #raw("sep?: string")],
  [#raw("string")],
  [Joins #raw("string(el)") with #raw("sep") (default #raw("\",\"")).],
  [#raw("arrayIncludes(a, value)")],
  [#raw("a: array"), #raw("value: any")],
  [#raw("boolean")],
  [Whether any element equals #raw("value").],
  [#raw("arrayMap(a, fn)")],
  [#raw("a: array"), #raw("fn: function")],
  [#raw("array")],
  [New array of #raw("fn(el)") for each element.],
  [#raw("arrayFilter(a, fn)")],
  [#raw("a: array"), #raw("fn: function")],
  [#raw("array")],
  [New array of elements where #raw("fn(el)") is truthy.],
  [#raw("arrayReduce(a, fn, initial)")],
  [#raw("a: array"), #raw("fn: function"), #raw("initial: any")],
  [#raw("any")],
  [Left-to-right fold starting from #raw("initial") via #raw("fn(acc, el)").],
  [#raw("arrayFind(a, fn)")],
  [#raw("a: array"), #raw("fn: function")],
  [#raw("any")],
  [First element where #raw("fn(el)") is truthy, or #raw("nil").],
  [#raw("arraySort(a, cmp?)")],
  [#raw("a: array"), #raw("cmp?: function")],
  [#raw("array")],
  [New stably sorted array (numeric/code-point order by default, or #raw("cmp(a, b)") returning #raw("<0"), #raw("0"), #raw(">0")).],
)

=== 2.5 Objects

Keys are coerced with #raw("string(key)") when passed to #raw("obj*") helpers.

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior]),
  [#raw("objKeys(o)")],
  [#raw("o: object")],
  [#raw("array")],
  [Keys in sorted code-unit order.],
  [#raw("objValues(o)")],
  [#raw("o: object")],
  [#raw("array")],
  [Values in sorted key order.],
  [#raw("objHas(o, key)")],
  [#raw("o: object"), #raw("key: any")],
  [#raw("boolean")],
  [Whether #raw("string(key)") exists in #raw("o").],
  [#raw("objGet(o, key)")],
  [#raw("o: object"), #raw("key: any")],
  [#raw("any")],
  [Value at #raw("string(key)"), or #raw("nil").],
  [#raw("objSet(o, key, value)")],
  [#raw("o: object"), #raw("key: any"), #raw("value: any")],
  [#raw("object")],
  [New object with #raw("string(key)") set to #raw("value").],
  [#raw("objDelete(o, key)")],
  [#raw("o: object"), #raw("key: any")],
  [#raw("object")],
  [New object without #raw("string(key)").],
  [#raw("objEntries(o)")],
  [#raw("o: object")],
  [#raw("array")],
  [Array of #raw("[key, value]") pairs in sorted key order.],
  [#raw("objMerge(a, ...rest)")],
  [#raw("a: object"), #raw("rest: object") (min 1)],
  [#raw("object")],
  [New object merging keys left-to-right; later values overwrite earlier ones.],
)

=== 2.6 JSON & Date/Time

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Errors]),
  [#raw("jsonParse(s)")],
  [#raw("s: string")],
  [#raw("any")],
  [Parses JSON into PulsarScript values (#raw("null") → #raw("nil")). Raises runtime error on invalid JSON or nesting depth #raw("> 64").],
  [#raw("jsonStringify(value)")],
  [#raw("value: any")],
  [#raw("string")],
  [Formats JSON with sorted keys. Raises runtime error on nesting depth #raw("> 64"), #raw("NaN")/#raw("±Infinity"), or #raw("function") values.],
  [#raw("clock()")],
  [—],
  [#raw("number")],
  [Current Unix epoch time in milliseconds.],
  [#raw("dateFormat(ms, pattern?)")],
  [#raw("ms: number"), #raw("pattern?: string")],
  [#raw("string")],
  [Formats UTC epoch ms (default #raw("\"YYYY-MM-DDTHH:mm:ss.SSSZ\"")).],
  [#raw("dateParse(s)")],
  [#raw("s: string")],
  [#raw("number | nil")],
  [Parses ISO-8601 UTC/offset string into epoch ms, or #raw("nil") if invalid.],
)

=== 2.7 Deterministic Random

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior]),
  [#raw("random()")],
  [—],
  [#raw("number")],
  [Pseudo-random number in #raw("[0, 1)").],
  [#raw("randomInt(a, b)")],
  [#raw("a: number"), #raw("b: number")],
  [#raw("number")],
  [Inclusive integer in #raw("[min(a, b), max(a, b)]") (bounds truncated toward zero).],
  [#raw("randomSeed(seed)")],
  [#raw("seed: number")],
  [#raw("nil")],
  [Seeds the VM's PRNG for repeatable runs on the same runtime (Go and TS use different algorithms).],
)

=== 2.8 Runtime, Events & Decorators

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior & Errors]),
  [#raw("registerHandler(name, handler)")],
  [#raw("name: string"), #raw("handler: string | function")],
  [#raw("nil")],
  [Exposes a handler function (or top-level function name) to the host under #raw("name").],
  [#raw("on(event, handler)")],
  [#raw("event: string"), #raw("handler: function")],
  [#raw("nil")],
  [Registers a listener invoked on #raw("DispatchEvent(event, payload)").],
  [#raw("emit(name, payload?)")],
  [#raw("name: string"), #raw("payload?: any")],
  [#raw("nil")],
  [Emits #raw("{name, payload}") to the host callback or VM event queue.],
  [#raw("sleep(ms)")],
  [#raw("ms: number")],
  [#raw("nil")],
  [Suspends execution for at least #raw("ms") ms (uncatchable #raw("ErrYielded")). Negative or non-finite #raw("ms") raises a runtime error.],
  [#raw("yield()")],
  [—],
  [#raw("nil")],
  [Yields control back to the host scheduler (uncatchable #raw("ErrYielded")).],
  [#raw("callApply(fn, args)")],
  [#raw("fn: function"), #raw("args: array")],
  [#raw("any")],
  [Calls #raw("fn") with elements of #raw("args") as positional arguments (max 255).],
  [#raw("applyDecorator(decorator, target, ctx)")],
  [#raw("decorator: function"), #raw("target: function"), #raw("ctx: object")],
  [#raw("function")],
  [Calls #raw("decorator(target)") or #raw("decorator(target, ctx)"); returns #raw("target") when result is #raw("nil").],
  [#raw("assert(condition, message?)")],
  [#raw("condition: any"), #raw("message?: string")],
  [#raw("any")],
  [Returns #raw("condition") if truthy; otherwise raises a catchable runtime error.],
)

#v(4pt)

== 3. Host Capability APIs (20 Functions)

Host calls are supplied by the embedding host (#raw("pulsaros-api"), #raw("host.ts"), or #raw("vmrun -sandbox-root")). Calling one without a host provider or without its declared capability scope in #raw("AppManifest.json") raises a catchable runtime error (#raw("permission denied") or #raw("host call not available")).

=== 3.1 Key-Value Store (#raw("kv"))

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Function], [Parameters], [Returns], [Behavior]),
  [#raw("kvGet(key)")],
  [#raw("key: string")],
  [#raw("any")],
  [Value stored under #raw("key") for #raw("(user, app)"), or #raw("nil").],
  [#raw("kvSet(key, value)")],
  [#raw("key: string"), #raw("value: any")],
  [#raw("any")],
  [Persists JSON-serializable #raw("value") under #raw("key").],
  [#raw("kvDelete(key)")],
  [#raw("key: string")],
  [#raw("any")],
  [Deletes #raw("key").],
)

=== 3.2 Filesystem Read (#raw("fs.read")) & Write (#raw("fs.write"))

Paths are scoped to #raw("AppData/<appId>") by default, to the user's full tree with #raw("fs.user"), or to an explicit desktop handle via #raw("grant:<handle>"). Path escapes (#raw("..")) fail with a runtime error.

#doc-table(
  columns: (1.45fr, 1.35fr, 0.8fr, 0.75fr, 1.85fr),
  headers: ([Function], [Parameters], [Returns], [Capability], [Behavior]),
  [#raw("fsRead(path)")],
  [#raw("path: string")],
  [#raw("string | nil")],
  [#raw("fs.read")],
  [Reads UTF-8 text file, or #raw("nil") if missing.],
  [#raw("fsList(path)")],
  [#raw("path: string")],
  [#raw("array")],
  [#raw("fs.read")],
  [Directory entries #raw("{name, dir, size, modified}").],
  [#raw("fsStat(path)")],
  [#raw("path: string")],
  [#raw("object | nil")],
  [#raw("fs.read")],
  [Entry metadata #raw("{name, dir, size, modified}"), or #raw("nil") if missing.],
  [#raw("fsExists(path)")],
  [#raw("path: string")],
  [#raw("boolean")],
  [#raw("fs.read")],
  [Whether #raw("path") exists.],
  [#raw("fsQuota()")],
  [—],
  [#raw("object")],
  [#raw("fs.read")],
  [#raw("{used, max}") storage quota in bytes.],
  [#raw("fsReadBase64(path)")],
  [#raw("path: string")],
  [#raw("string | nil")],
  [#raw("fs.read")],
  [Reads binary file as Base64, or #raw("nil") if missing.],
  [#raw("fsWrite(path, content)")],
  [#raw("path: string"), #raw("content: any")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Writes #raw("string(content)"), creating missing parent folders.],
  [#raw("fsWriteBase64(path, data)")],
  [#raw("path: string"), #raw("data: string")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Decodes Base64 and writes binary bytes.],
  [#raw("fsDelete(path)")],
  [#raw("path: string")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Deletes file or folder recursively.],
  [#raw("fsMkdir(path)")],
  [#raw("path: string")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Creates folder and missing parents.],
  [#raw("fsRename(from, to)")],
  [#raw("from: string"), #raw("to: string")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Renames or moves within root/grant boundary.],
  [#raw("fsCopy(from, to)")],
  [#raw("from: string"), #raw("to: string")],
  [#raw("boolean")],
  [#raw("fs.write")],
  [Recursively copies within root/grant boundary.],
)

=== 3.3 Events, Windows & IPC

#doc-table(
  columns: (1.45fr, 1.35fr, 0.8fr, 0.75fr, 1.85fr),
  headers: ([Function], [Parameters], [Returns], [Capability], [Behavior]),
  [#raw("emitEvent(payload?)")],
  [#raw("payload?: any")],
  [#raw("any")],
  [#raw("events")],
  [Emits an event to the host or internal VM queue.],
  [#raw("pollEvent()")],
  [—],
  [#raw("any")],
  [#raw("events")],
  [Dequeues next event, or #raw("nil").],
  [#raw("notifyWindow(payload)")],
  [#raw("payload: any")],
  [#raw("nil")],
  [#raw("window")],
  [Sends #raw("payload") to open app windows as an SDK #raw("script.event").],
  [#raw("ipcSetContext(deviceId, processId)")],
  [#raw("deviceId: string"), #raw("processId: string")],
  [#raw("nil")],
  [#raw("ipc")],
  [Sets target context for #raw("ipcSend") (cannot impersonate another device/process on server).],
  [#raw("ipcSend(channel, op, payload)")],
  [#raw("channel: string"), #raw("op: string"), #raw("payload: any")],
  [#raw("any")],
  [#raw("ipc")],
  [Sends a PulsarOS IPC message; enforced against manifest channel/op scopes and rate limits.],
)

#v(4pt)

== 4. Virtual Module #raw("\"pulsar:decorators\"") (13 Exports)

Imported via #raw("import { ... } from \"pulsar:decorators\";") (source: #text(fill: accent)[#raw("stdlib/decorators.ts")]).

#doc-table(
  columns: (1.55fr, 1.4fr, 0.85fr, 2.2fr),
  headers: ([Export], [Kind], [Signature], [Behavior & Assertions]),
  [#raw("isDecoratorContext")],
  [#raw("function")],
  [#raw("isDecoratorContext(v: any): boolean")],
  [#raw("true") when #raw("v") is an object with #raw("__pulsarDecoratorContext == true").],
  [#raw("createDecorator")],
  [#raw("function")],
  [#raw("createDecorator(builder): function")],
  [Wraps #raw("builder") so the decorator works both bare (#raw("@dec")) and called (#raw("@dec(...args)")). Asserts #raw("builder") and returned decorator are functions.],
  [#raw("compose")],
  [#raw("function")],
  [#raw("compose(...decorators): (fn, ctx) => function")],
  [Composes decorators right-to-left (bottom-to-top). Asserts every arg is a function.],
  [#raw("handler")],
  [#raw("const")],
  [#raw("@handler") / #raw("@handler(name?: string)")],
  [Registers function via #raw("registerHandler(name ?? ctx.name, fn)"). Asserts #raw("<= 1") arg and string name if provided.],
  [#raw("onEvent")],
  [#raw("function")],
  [#raw("onEvent(eventName: string): (fn, ctx) => function")],
  [Registers function via #raw("on(eventName, fn)"). Asserts string #raw("eventName").],
  [#raw("deprecated")],
  [#raw("const")],
  [#raw("@deprecated") / #raw("@deprecated(message?: string)")],
  [Pass-through at runtime; triggers compile/lint warnings at call sites.],
  [#raw("memoize")],
  [#raw("const")],
  [#raw("@memoize") / #raw("@memoize(maxSize?: number)")],
  [Caches return values keyed by #raw("jsonStringify(callArgs)") (falls back to #raw("string(callArgs)")), with optional FIFO eviction when #raw("maxSize > 0"). Asserts integer #raw(">= 0").],
  [#raw("once")],
  [#raw("const")],
  [#raw("@once")],
  [Calls the wrapped function once and returns the cached result on subsequent calls. Asserts 0 args.],
  [#raw("retry")],
  [#raw("const")],
  [#raw("@retry") / #raw("@retry(attempts = 3, delayMs = 0)")],
  [Retries thrown runtime errors up to #raw("attempts") (#raw(">= 1") integer), optionally sleeping #raw("delayMs") (#raw(">= 0") finite) between attempts.],
  [#raw("log")],
  [#raw("const")],
  [#raw("@log") / #raw("@log(label?: string)")],
  [Prints #raw("[label] call(...)") before and #raw("[label] -> result") after invocation.],
  [#raw("timed")],
  [#raw("const")],
  [#raw("@timed") / #raw("@timed(label?: string)")],
  [Measures execution with #raw("clock()") and prints #raw("[label] <N>ms").],
  [#raw("validate")],
  [#raw("function")],
  [#raw("validate(predicate, message = \"validation failed\")")],
  [Asserts #raw("predicate(...callArgs)") is truthy before invoking the wrapped function.],
  [#raw("catchDefault")],
  [#raw("function")],
  [#raw("catchDefault(fallback = nil)")],
  [Catches runtime errors and returns #raw("fallback").],
)

#v(4pt)

== 5. Embedding APIs

=== 5.1 Go VM (#raw("github.com/PulsarDynamics/pulsarscript/vm"))

#strong[Module Loading & Construction:]

- #raw("LoadModule(data []byte) (Module, error)") — Parses JSON bytecode (v0–v4), validates header, and runs #raw("VerifyModule").
- #raw("VerifyModule(mod Module) error") — Validates opcodes, jump/function/upvalue bounds, and #raw("HOST_CALL") registry contracts.
- #raw("HostAPIJSON() string") — Returns the embedded #raw("vm/hostapi.json") specification.
- #raw("NewVM(mod Module, host HostCallbacks) *VM") / #raw("NewVMWithConfig(mod Module, host HostCallbacks, cfg VMConfig) *VM")
- Preset configs: #raw("DefaultVMConfig()"), #raw("RPCVMConfig()"), #raw("ServiceVMConfig()").

#strong[Execution & Async Suspension:]

- #raw("vm.Run() error") / #raw("vm.RunWithBudget(maxSteps int, maxDuration time.Duration) error")
- #raw("vm.DispatchHandler(name string, args []Value) (Value, error)") / #raw("DispatchHandlerWithBudget(...)")
- #raw("vm.DispatchEvent(name string, payload Value) error") / #raw("DispatchEventWithBudget(...)")
- #raw("vm.Tick(maxSteps int, maxDuration time.Duration) TickResult") / #raw("vm.TickLoop(...)")
- #raw("vm.Suspended() bool"), #raw("vm.PendingHostCall() *PendingHostCall"), #raw("vm.ResumeAsync(result Value, callErr error) error"), #raw("vm.ContinueWithBudget(...)")
- #raw("vm.TopOfStack() (Value, bool)") — Reads stack top value (e.g., after debugger halt).

#strong[Disassembly & #raw(".puls.decomp"):]

- #raw("DisassembleStructured(mod Module) Disassembly") — Returns constants, sorted functions with #raw("EndAddress") and #raw("RetIPs"), annotated instructions, and listing.
- #raw("FormatDecomp(meta DecompMeta, d Disassembly) string") — Emits #raw(".puls.decomp") text format.

#strong[Runtime Function Hooks:]

- #raw("vm.AddHook(h FunctionHook) error") (#raw("HookBefore"), #raw("HookAfter"), #raw("HookReplace"); supports declarative #raw("ReturnValue") or compiled #raw("HookModule"); optional #raw("ReturnIP") for #raw("after") hooks).
- #raw("vm.RemoveHook(id string) bool"), #raw("vm.ClearHooks()"), #raw("vm.Hooks() []FunctionHook").

#strong[Interactive Debugger (#raw("*Debugger")):]

- #raw("NewDebugger(vm *VM) *Debugger")
- Breakpoints: #raw("AddBreakpoint(file, line)"), #raw("AddIPBreakpoint(ip)"), #raw("AddFunctionBreakpoint(name, onReturn)"), plus #raw("Remove*"), #raw("ClearBreakpoints"), #raw("Breakpoints"), #raw("IPBreakpoints"), #raw("FunctionBreakpoints").
- Execution: #raw("Continue()"), #raw("StepIn()"), #raw("StepOver()"), #raw("StepOut()"), #raw("StepInstruction()"), #raw("Snapshot(reason)"), #raw("ResetBudgets()").
- Live mutations: #raw("SetLocal(frameIdx, name, val)"), #raw("SetGlobal(name, val)"), #raw("SetReturnValue(val)") (valid when paused on #raw("OpReturn")).

=== 5.2 TypeScript Interpreter (#raw("host.ts"))

#raw("import { createInterpreter, runSource } from \"./host\";\n\nconst res = runSource(`print(\"hi\");`, {\n  ipc: { send(env) { return null; } },\n  io: { readFile, writeFile, listDir },\n  events: { emit(payload) {}, poll() { return null; } },\n  limits: { maxSteps: 250_000, timeoutMs: 1500, maxCallDepth: 256 },\n});", lang: "ts", block: true)

- #raw("createInterpreter(options?: InterpreterOptions): Interpreter") — Constructs a reusable interpreter instance with host bridges.
- #raw("runSource(source: string, options?: InterpreterOptions): RunResult") — Lexes, links, analyzes, and runs code, returning #raw("{ success, interpreter?, error? }") without throwing on script errors.


#part-divider(label: "Part IV", title: "Tooling & Ecosystem Guide", subtitle: "Compilers, runtimes, formatter, linter, LSP, VS Code extension, WASM, and CI automation.")
= Part IV: Tooling & Ecosystem Guide

Great language tooling matters as much as syntax. This guide covers installing and using the PulsarScript compilers, runtimes, formatter, linter, manifest validator, debugger, LSP server, VS Code extension, and CI automation.

#v(4pt)

== 1. Prerequisites & Package Management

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

== 2. Compilers (#raw("compile.ts") & #raw("pulsarc"))

=== 2.1 TypeScript Compiler (#raw("compile.ts"))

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

=== 2.2 Self-Hosted Go CLI (#raw("pulsarc"))

Located at #raw("vm/cmd/pulsarc"), it bundles the compiler, runner, formatter, linter, manifest validator, LSP, and REPL in a single Go binary:

#raw("cd vm\ngo run ./cmd/pulsarc compile -g -s script.puls script.json\ngo run ./cmd/pulsarc run script.puls\ngo run ./cmd/pulsarc fmt --check script.puls\ngo run ./cmd/pulsarc lint --manifest AppManifest.json script.puls\ngo run ./cmd/pulsarc validate-manifest AppManifest.json\ngo run ./cmd/pulsarc lsp\ngo run ./cmd/pulsarc repl", lang: "bash", block: true)

Pass #raw("--bundle <path>") to test against an external compiler bytecode bundle instead of the embedded one.

=== 2.3 Integration with PulsarOS (#raw("PULSARSCRIPT_COMPILE"))

#raw("fruit build"), #raw("fruit dev"), and #raw("pulsaros-api") (for optional server-side hook compilation) invoke whatever command is set in #raw("PULSARSCRIPT_COMPILE"):

#raw("export PULSARSCRIPT_COMPILE=\"bun run /path/to/pulsarscript/compile.ts\"", lang: "bash", block: true)

#v(4pt)

== 3. Runtimes, REPL & Debuggers

=== 3.1 Go VM Runner (#raw("vmrun"))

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

=== 3.2 Interactive REPL

#raw("bun run repl\n# or test scripted REPL commands:\nbun run test-repl", lang: "bash", block: true)

See #text(fill: accent)[#raw("REPL.md")] for REPL commands and inspection helpers.

=== 3.3 WebAssembly VM & Browser Script Studio

#raw("bun run build:wasm   # builds site/pulsarvm.wasm + .br/.gz + site/wasm_exec.js\nbun run gen:site     # regenerates docs, schemas, llms.txt, and site/pulsar-runtime.js\nbun run site         # serves the docs portal and Script Studio locally", lang: "bash", block: true)

The browser Script Studio runs the real Go VM compiled to WebAssembly with an in-memory mock host (#raw("fs.*"), #raw("kv.*"), events) and interactive breakpoints.

=== 3.4 Bytecode Decompilation (#raw(".puls.decomp")) & Live API Debugging

On #raw("pulsaros-api"), installed PulsarScript apps support:

#enum.item(1)[#raw("POST /v1/apps/{appId}/debug/decompile") — Generates #raw("<script>.puls.decomp") with function addresses and #raw("OpReturn") offsets (#raw("retIPs")), optionally saving to #raw("Decompiled/<appId>/<version>/<script>.puls.decomp") when #raw("saveToFiles: true").]
#enum.item(2)[#raw("POST /v1/apps/{appId}/debug/sessions") — Opens an ephemeral interactive debugger with line/function/IP breakpoints and live paused mutation (#raw("setLocal"), #raw("setGlobal"), #raw("setReturnValue")).]
#enum.item(3)[#raw("/v1/apps/{appId}/hooks") — Registers per-user #raw("before"), #raw("after"), or #raw("replace") hooks (unlocked strictly after decompiling the installed bytecode hash).]

#v(4pt)

== 4. Formatter (#raw("bun run fmt"))

Formats #raw(".puls") files into one canonical AST style:

#raw("bun run fmt -- --write scripts/*.puls   # rewrite files in place\nbun run fmt -- --check scripts/*.puls   # exit 1 if unformatted (CI gate)\ncat script.puls | bun run fmt -- --stdin", lang: "bash", block: true)

#v(4pt)

== 5. Linter (#raw("bun run lint"))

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

== 6. Manifest Validation & App Packaging

Apps declare scripts and permissions in #raw("AppManifest.json") validated against #raw("contracts/app_manifest.schema.json"):

#raw("cd vm && go run ./cmd/pulsarc validate-manifest path/to/AppManifest.json", lang: "bash", block: true)

In #raw("pulsaros-api"), #raw("fruit build") and #raw("appbundle package") compile stale scripts, validate declared vs. registered handlers, and pack #raw(".pulsar") archives.

#v(4pt)

== 7. LSP & IDE Integrations

=== 7.1 VS Code Extension (#raw("editors/vscode"))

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

=== 7.2 Other Editors (Neovim, Helix, Zed, Emacs)

Start the language server over stdio with either:

#raw("bun run lsp\n# or standalone Go binary:\npulsarc lsp", lang: "bash", block: true)

Configure your editor's LSP client to attach to filetype #raw("pulsarscript") (#raw(".puls"), #raw(".poo")) using either command.

#v(4pt)

== 8. Quality, Fuzzing & Release Automation

#raw("# TypeScript checks\nbun run typecheck\nbun test\nbun run conformance -- --require-vm --require-wasm\nbun run fuzz:compiler -- --iterations 5000\n\n# Go VM checks\ncd vm\ngofmt -l .\ngo vet ./...\nGOOS=js GOARCH=wasm go vet ./cmd/vmwasm\ngo test -race ./...\ngo test -fuzz=FuzzLoadModuleAndRun -fuzztime=5s .\n\n# Regenerate docs & site assets\nbun run gen:hostapi   # refreshes SPEC.md §8 from vm/hostapi.json\nbun run gen:site      # refreshes site/docs-data.js, schemas, llms.txt, and HTML", lang: "bash", block: true)

CI workflows (#raw(".github/workflows/")):

- #raw("ci.yml") — Runs PR typecheck, tests, conformance, and Go vet/tests.
- #raw("nightly.yml") — Runs extended compiler & Go VM fuzzing plus benchmarks.
- #raw("wasm-release.yml") — Automatically tags #raw("wasm/vX.Y.Z") and attaches pre-built WASM assets on #raw("main").


#part-divider(label: "Part V", title: "Release Notes & Migration Guide", subtitle: "Compatibility policy, release history, breaking changes, and upgrade playbooks.")
= Part V: Release Notes & Migration Guide

This document tracks PulsarScript releases, bytecode/host-API compatibility guarantees, breaking changes, deprecations, and upgrade playbooks for script authors and Go VM embedders.

#v(4pt)

== 1. Versioning & Compatibility Policy

- #strong[Language & Go VM tags:] Go embedders pin #raw("github.com/PulsarDynamics/pulsarscript/vm") using #strong[#raw("vm/vX.Y.Z")] tags.
- #strong[WASM tags:] Browser runtime releases use #strong[#raw("wasm/vX.Y.Z")] tags produced by #raw(".github/workflows/wasm-release.yml").
- #strong[Bytecode compatibility (N / N−1):] The Go VM guarantees loading of at least the current bytecode version (#strong[N]) and previous version (#strong[N−1]). Currently, Bytecode v4 VM loads versions #strong[0 through 4] and rejects unknown/future versions with an explicit error.
- #strong[Host API deprecations:] Entries in #raw("vm/hostapi.json") may carry #raw("\"deprecated\": \"<note>\""). #raw("SemanticAnalyzer") and the linter emit compile warnings for at least one minor release before removal.

#v(4pt)

== 2. Release History

=== v1.4.1 (#raw("vm/v1.4.1") / #raw("wasm/v1.4.1"))

#strong[Bytecode Disassembler & #raw(".puls.decomp") Polish (#raw("vm/disasm.go")):]

- #strong[Exact function bounds & nested attribution:] Uses the compiler's pre-function skip #raw("OpJump") to compute #raw("EndAddress") and resolves the innermost enclosing function in #raw("fnIdxAt"), eliminating leaked inter-function #raw("goto")s and separating trailing top-level code (#raw("registerHandler(...)"), #raw("halt;")) into a dedicated #raw("// @main") section.
- #strong[Consistent parameter naming:] Unnamed parameter slots (including variadic rest slots) render as #raw("arg0"), #raw("arg1"), ... consistently across function headers, comments, and bodies when #raw("localNames") is absent.
- #strong[Cleaner control flow & expressions:] Adds #raw("Lxxxx:") jump-target labels, suppresses no-op #raw("JUMP 0") fallthrough #raw("goto")s, simplifies #raw("!!") double negations and flips comparisons on #raw("JUMP_IF_FALSE") (#raw("!(a >= b)") → #raw("a < b")), unwraps redundant outer parens, and uses dot notation on #raw("INDEX_SET 1").
- #strong[Noise reduction:] Suppresses redundant pure #raw("POP") statements (#raw("SET_LOCAL; GET_LOCAL; POP")) and marks unreachable compiler-emitted trailing #raw("CONST nil; RETURN") sequences as #raw("// (unreachable implicit return)").

#strong[Version Sync:]

- Bumped #raw("package.json"), #raw("compiler/codegen.puls"), #raw("vm/pulsarc") embedded compiler bundle, #raw("vm/cmd/vmwasm"), #raw("editors/vscode/package.json"), and rebuilt #raw("site/pulsarvm.wasm") (#raw(".br"), #raw(".gz")), docs site payload, and Typst PDFs to #raw("1.4.1").

=== v1.4 (#raw("vm/v1.4.0") / #raw("wasm/v1.4.0"))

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

=== v1.3 (#raw("wasm/v1.3.0"))

#strong[Language & Compiler:]

- Bytecode #strong[v4]: adds #raw("CALL_APPLY") (opcode #raw("52")) and #raw("FunctionEntry.variadic") for rest parameters (#raw("...args")).
- Function decorators (#raw("@handler"), #raw("@on"), #raw("@deprecated"), custom decorators) and virtual standard decorator library #raw("\"pulsar:decorators\"") (13 exports).
- #raw("callApply(fn, args)") and #raw("applyDecorator(decorator, target, ctx)") core built-ins.
- VS Code extension updated to #raw("1.3.0") with decorator completions, snippets, and Quick Fixes.

#strong[Docs & Site:]

- Added static pre-rendered docs, #raw("llms.txt") / #raw("llms-full.txt"), and security/error/AI guides.

=== v1.2 (#raw("vm/v1.2.0") / #raw("wasm/v1.2.0"))

- Bytecode #strong[v3]: #raw("CLOSURE"), #raw("GET_UPVALUE"), #raw("SET_UPVALUE"), #raw("CLOSE_UPVALUE"), #raw("upvalues"), #raw("selfSlot"), multi-file #raw("sources")/#raw("fileMap").
- First-class closures and function expressions with Lua-style upvalues.
- Build-time #raw("import") / #raw("export") module linking (#raw("Linker.ts")).
- Template literals #raw("`hi ${name}`"), string escapes (#raw("\\n"), #raw("\\t"), #raw("\\r"), #raw("\\\\"), #raw("\\\""), #raw("\\u{...}")), block comments #raw("/* ... */"), ternary #raw("?:"), hex #raw("0x...") and scientific #raw("1e3") literals.
- Conchon–Filliâtre copy-on-write persistent collections preserving D15 value semantics.
- Memory/heap/string/collection caps (#raw("MemoryLimitError")), #raw("RPCVMConfig"), #raw("ServiceVMConfig").
- Async host call suspension (#raw("ErrSuspended"), #raw("PendingHostCall"), #raw("ResumeAsync"), #raw("ContinueWithBudget")).
- Source-level #raw("Debugger"), formatter (#raw("fmt.ts")), linter (#raw("lint.ts")), stdio LSP (#raw("lsp/server.ts")), Go WASM VM (#raw("cmd/vmwasm")), and Browser Script Studio.

=== v0.4 – v0.5 (#raw("vm/v0.4.0"), #raw("vm/v0.5.0"))

- Bytecode #strong[v2]: #raw("INDEX_GET"), #raw("INDEX_SET"), #raw("MOD"), #raw("FUNC"), #raw("CALL_VALUE"), #raw("ITER_ITEMS").
- Resolved defects D1–D19 (#raw("SPEC.md") §12), including:
  - Unified #raw("vm/hostapi.json") registry (D3, D5).
  - Default step/time budgets (D10).
  - Unified #raw("script.handlers") manifest shape (D12).
  - Accurate #raw("lineMap") across all expressions (D18) and clean #raw("return") unwinding inside #raw("try") (D19).

#v(4pt)

== 3. Breaking Changes & Deprecations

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

== 4. Migration Playbooks

=== 4.1 Upgrading Scripts: v0.5 → v1.2 → v1.3

#enum.item(1)[#strong[Rename legacy extensions:] Rename #raw(".poo") files to #raw(".puls") and update #raw("AppManifest.json") #raw("script.source") / #raw("script.bundle") paths.]
#enum.item(2)[#strong[Migrate manifest handlers:] Replace #raw("script.exports") / #raw("script.services") arrays with:]

#raw("\"script\": {\n  \"bundle\": \"scripts/main.json\",\n  \"source\": \"scripts/main.puls\",\n  \"handlers\": [\n    { \"name\": \"analyze\", \"mode\": \"rpc\" },\n    { \"name\": \"watcher\", \"mode\": \"service\" }\n  ]\n}", lang: "json", block: true)

#enum.item(3)[#strong[Adopt #raw("@handler") / #raw("@on") (optional):] Replace boilerplate #raw("registerHandler") / #raw("on") calls at the bottom of scripts with #raw("@handler") and #raw("@on(\"event\")"), or import utilities from #raw("\"pulsar:decorators\"").]
#enum.item(4)[#strong[Update string workarounds:] Replace helper functions used to emit newlines with native #raw("\\n") escapes or template literals.]
#enum.item(5)[#strong[Recompile with debug metadata & run checks:]]

#raw("bun run fmt -- --write scripts/*.puls\nbun run lint -- --manifest AppManifest.json scripts/main.puls\nbun run compile -- -g -s scripts/main.puls scripts/main.json", lang: "bash", block: true)

Bytecode v2/v3 bundles continue to load on the v1.3 VM, but recompiling to Bytecode v4 is required for rest parameters, decorators, and #raw("localNames") debugger support.

=== 4.2 Upgrading Go VM Embedders: #raw("vm/v1.2.0") → #raw("vm/v1.4.0")

#enum.item(1)[#strong[Bump #raw("go.mod"):]]

#raw("GOPRIVATE=github.com/PulsarDynamics/* go get github.com/PulsarDynamics/pulsarscript/vm@v1.4.0", lang: "bash", block: true)

(100% backward compatible with #raw("vm/v1.2.0") callers — existing #raw("NewVM"), #raw("DispatchHandler"), #raw("Tick"), and #raw("Debugger") code compiles unchanged.)

#enum.item(2)[#strong[Adopt structured disassembly (#raw(".puls.decomp")):]]

#raw("disasm := pulsarscriptvm.DisassembleStructured(mod)\ndecomp := pulsarscriptvm.FormatDecomp(pulsarscriptvm.DecompMeta{\n    AppID:          appID,\n    Version:        appVersion,\n    BytecodeSHA256: bytecodeHash,\n    Compiler:       mod.Compiler,\n    Exports:        exports,\n    Services:       services,\n}, disasm)", lang: "go", block: true)

#enum.item(3)[#strong[Attach runtime hooks (optional):]]

#raw("err := vm.AddHook(pulsarscriptvm.FunctionHook{\n    ID:             \"h1\",\n    TargetName:     \"add\",\n    Point:          pulsarscriptvm.HookAfter,\n    HasReturnValue: true,\n    ReturnValue:    pulsarscriptvm.Number(69),\n})", lang: "go", block: true)

#enum.item(4)[#strong[Use live debugger mutations (optional):]]

#raw("dbg := pulsarscriptvm.NewDebugger(vm)\ndbg.AddIPBreakpoint(retIP)\nsnap := dbg.Continue()\nif snap.Opcode == \"RETURN\" {\n    _ = dbg.SetReturnValue(pulsarscriptvm.Number(69))\n}\nsnap = dbg.Continue()\ntop, _ := vm.TopOfStack()", lang: "go", block: true)
