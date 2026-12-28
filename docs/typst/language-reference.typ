#import "template.typ": pulsar-doc, callout, doc-table, accent

#show: pulsar-doc.with(
  title: "Language Reference Manual",
  subtitle: "Lexical rules, EBNF grammar, types, primitives, side effects, Bytecode v4, and VM hooks.",
  category: "Normative Specification",
  outline-depth: 2,
)

#strong[Version:] PulsarScript v1.3 (#raw("SPEC.md") v1.0, Bytecode v4) #strong[Scope:] This manual is strictly normative. It catalogs PulsarScript's lexical rules, grammar, type system, primitive semantics, side effects, scoping, error model, limits, bytecode format, and runtime extension contracts so compiler authors, VM implementers, and experienced developers agree on exact behavior.

New to PulsarScript? Start with the #text(fill: accent)[Getting-Started Guide & Tutorials] and #text(fill: accent)[First-App Guide] before reading this specification.

#v(4pt)

= 1. Authority & Runtimes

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

= 2. Lexical Structure

== 2.1 Source Encoding & File Extensions

- Source files are #strong[UTF-8] and read as a complete unit.
- Canonical source extension: #strong[#raw(".puls")] (#raw(".poo") is deprecated and compiles with a warning).
- Compiled app package extension: #strong[#raw(".pulsar")] (#raw(".app") is legacy and still read).
- Decompiled bytecode extension: #strong[#raw(".puls.decomp")] (MIME type #raw("text/x-pulsarscript-decomp; charset=utf-8")).

== 2.2 Whitespace, Line Tracking & Comments

- Space (#raw(" ")), tab (#raw("\\t")), carriage return (#raw("\\r")), and newline (#raw("\\n")) separate tokens.
- Newlines advance the 1-based line counter tracked in diagnostics and bytecode #raw("lineMap").
- Single-line comments start with #raw("//") and extend to end of line.
- Block comments use #raw("/* ... */") and #strong[do not nest]. An unterminated block comment is a lexical error.

== 2.3 Keywords & Contextual Identifiers

Reserved keywords (cannot be used as identifiers):

#raw("var       const     function  return    if        else\nwhile     for       break     continue  print     try\ncatch     true      false     nil       import    export", block: true)

Contextual identifiers (special only in specific syntactic positions; valid identifiers everywhere else):

- #raw("of") — in #raw("for (var x of expr)") / #raw("for (const x of expr)")
- #raw("from") — in #raw("import { ... } from \"specifier\";")
- #raw("as") — in #raw("import { a as b }") / #raw("export { a as b }")

== 2.4 Identifiers

An identifier begins with an ASCII letter (#raw("A-Z"), #raw("a-z")) or #raw("_"), followed by zero or more ASCII letters, digits (#raw("0-9")), or #raw("_"). Identifiers are case-sensitive.

== 2.5 Numeric Literals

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

== 2.6 String & Template Literals

- #strong[Double-quoted strings] #raw("\"...\"") and #strong[backtick template literals] #raw("`...`") may span multiple lines.
- #strong[Supported escape sequences in both forms:]
  - #raw("\\n") (U+000A), #raw("\\t") (U+0009), #raw("\\r") (U+000D), #raw("\\\\") (backslash), #raw("\\\"") (double quote)
  - #raw("\\u{X...}") — 1 to 6 hex digits encoding a valid Unicode scalar value #raw("0x0..0x10FFFF"), excluding UTF-16 surrogates (#raw("0xD800..0xDFFF")).
- #strong[Additional template literal escapes:] #raw("\\`") (backtick) and #raw("\\$") (literal #raw("$") before #raw("{")). A bare #raw("$") not followed by #raw("{") needs no escape.
- #strong[Invalid escapes:] Any other escape sequence (such as #raw("\\q"), #raw("\\'"), #raw("\\$") inside #raw("\"...\""), or #raw("\\`") inside #raw("\"...\"")) is a lexical error.
- #strong[Interpolation:] #raw("${expr}") inside template literals accepts arbitrary expressions (including nested templates and object literals). Parts are evaluated strictly left-to-right and concatenated using canonical stringification (§4.3).
- #strong[Not supported:] Single-quoted string literals (#raw("'...'")) and tagged templates.
- Unterminated strings, template literals, or Unicode escapes are lexical errors.

== 2.7 Operators & Punctuation

#raw("+   -   *   /   %   !   =   +=  -=  *=  /=  %=\n==  !=  <   <=  >   >=  &&  ||  ?   :\n(   )   {   }   [   ]   .   ... ,   ;   @", block: true)

There is no #raw("++"), #raw("--"), #raw("switch"), #raw("do...while"), #raw("let"), or arrow-function #raw("=>") syntax. Any unrecognized character produces a lexical error (#raw("Unexpected character")).

#v(4pt)

= 3. Formal Grammar Summary (EBNF)

#raw("program        = { import_decl | export_decl | statement } EOF ;\n\nimport_decl    = \"import\" \"{\" import_list \"}\" \"from\" STRING \";\" ;\nimport_list    = import_spec { \",\" import_spec } [ \",\" ] ;\nimport_spec    = IDENT [ \"as\" IDENT ] ;\n\nexport_decl    = \"export\" ( var_decl | const_decl | func_decl | \"{\" export_list \"}\" \";\" ) ;\nexport_list    = export_spec { \",\" export_spec } [ \",\" ] ;\nexport_spec    = IDENT [ \"as\" IDENT ] ;\n\nstatement      = var_decl | const_decl | func_decl\n               | if_stmt | while_stmt | for_stmt | for_of_stmt\n               | return_stmt | break_stmt | continue_stmt\n               | print_stmt | try_stmt | block | expr_stmt ;\n\nvar_decl       = \"var\" IDENT [ \"=\" expr ] \";\" ;\nconst_decl     = \"const\" IDENT \"=\" expr \";\" ;\nfunc_decl      = { decorator } \"function\" IDENT \"(\" [ param_list ] \")\" block ;\nparam_list     = IDENT { \",\" IDENT } [ \",\" \"...\" IDENT ]\n               | \"...\" IDENT ;\ndecorator      = \"@\" postfix_expr ;   (* @ident, @a.b, @f(args), @f(a)(b), @(expr) *)\n\nblock          = \"{\" { statement } \"}\" ;\nif_stmt        = \"if\" \"(\" expr \")\" statement [ \"else\" statement ] ;\nwhile_stmt     = \"while\" \"(\" expr \")\" statement ;\nfor_stmt       = \"for\" \"(\" ( var_decl | expr_stmt | \";\" ) [ expr ] \";\" [ expr ] \")\" statement ;\nfor_of_stmt    = \"for\" \"(\" ( \"var\" | \"const\" ) IDENT \"of\" expr \")\" statement ;\nreturn_stmt    = \"return\" [ expr ] \";\" ;\nbreak_stmt     = \"break\" \";\" ;\ncontinue_stmt  = \"continue\" \";\" ;\nprint_stmt     = \"print\" \"(\" expr \")\" \";\" ;\ntry_stmt       = \"try\" block \"catch\" [ \"(\" IDENT \")\" ] block ;\nexpr_stmt      = expr \";\" ;", block: true)

== 3.1 Statement Terminators

Statements end with #raw(";") #strong[except] block statements (#raw("{ ... }")), #raw("if"), #raw("while"), #raw("for"), #raw("function"), and #raw("try").

== 3.2 Operator Precedence & Associativity (Lowest to Highest)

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

= 4. Type System, Primitives & Representation

== 4.1 Runtime Types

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

== 4.2 Truthiness

Only #strong[#raw("nil")] and #strong[#raw("false")] are falsy. Every other value — including #raw("0"), #raw("-0"), #raw("NaN"), #raw("\"\""), #raw("[]"), and #raw("{}") — is #strong[truthy].

== 4.3 Canonical Stringification

#raw("print(v)"), #raw("string(v)"), #raw("concat(...)"), template interpolation, and string #raw("+") all use one canonical representation:

- #strong[Numbers:] JavaScript #raw("Number.prototype.toString") rules — shortest round-tripping decimal form for #raw("1e-6 <= |x| < 1e21") (e.g., #raw("5"), #raw("3.5"), #raw("0.30000000000000004")), scientific notation outside that range (#raw("1e+21"), #raw("1e-7")), #raw("-0") renders as #raw("\"0\""), and non-finite values render as #raw("\"NaN\""), #raw("\"Infinity\""), #raw("\"-Infinity\"").
- #strong[Booleans:] #raw("\"true\"") or #raw("\"false\"").
- #strong[Nil:] #raw("\"nil\"").
- #strong[Strings:] Unquoted text when printed directly; JSON-escaped quoted strings when nested inside arrays or objects.
- #strong[Arrays:] #raw("\"[e1, e2]\"") separated by #raw("\", \""); empty array is #raw("\"[]\"").
- #strong[Objects:] #raw("\"{k: v}\"") with keys sorted in ascending code-unit order. Identifier keys print bare (#raw("a: 1")); non-identifier keys are JSON-quoted (#raw("\"with space\": 1")). Empty object is #raw("\"{}\"").
- #strong[Functions:] #raw("\"<fn name>\"") or #raw("\"<fn anonymous>\"").

== 4.4 Value Semantics & Copy-on-Write Persistence (D15)

Arrays and objects strictly obey #strong[value semantics]: no operation mutates an existing array or object observed through another variable.

- Built-ins such as #raw("arrayPush"), #raw("arrayConcat"), #raw("objSet"), and #raw("objDelete") return new values; callers must assign the return value.
- #raw("arrayPop(a)") returns the last element (or #raw("nil")) and leaves #raw("a") unchanged.
- In the Go VM, arrays and objects are backed by Conchon–Filliâtre persistent copy-on-write (CoW) handles so unshared linear updates (#raw("a[len(a)] = v"), #raw("o[k] = v")) run in amortized O(1) time without cloning the entire container, while any prior snapshot remains immutable.

#v(4pt)

= 5. Expressions, Evaluation Order & Side Effects

== 5.1 Arithmetic

- #raw("+"), #raw("-"), #raw("*"), #raw("/") operate on two numbers with IEEE-754 semantics, except #strong[division by zero is a catchable runtime error].
- #raw("%") computes remainder with the sign of the dividend (#raw("-7 % 3 == -1"), #raw("7.5 % 2 == 1.5")). #strong[Modulo by zero is a catchable runtime error].
- Unary #raw("-") requires a number.
- #strong[#raw("+") concatenation rule (D6):] If either operand of #raw("+") is a string, the other operand is converted via canonical stringification (§4.3) and concatenated. Because #raw("+") is left-associative, #raw("1 + 2 + \"x\"") evaluates to #raw("\"3x\""), while #raw("\"x\" + 1 + 2") evaluates to #raw("\"x12\"").
- Any other arithmetic on non-numbers (e.g., #raw("true + 1"), #raw("-\"1\"")) raises a catchable runtime error.

== 5.2 Comparison & Equality

- #raw("<"), #raw("<="), #raw(">"), #raw(">=") compare either two #strong[numbers] or two #strong[strings] (lexicographically by Unicode code point, ensuring astral code points like #raw("\"\\u{1F600}\"") sort after #raw("\"\\u{FFFF}\"") identically across Go UTF-8 and JS runtimes). Comparing mixed types (#raw("\"1\" < 2")) or other types raises a catchable runtime error.
- #raw("==") and #raw("!=") perform #strong[no type coercion]: #raw("1 == \"1\"") is #raw("false"), #raw("nil == false") is #raw("false").
- #strong[Arrays and objects] compare structurally and recursively by content (#raw("[1, [2]] == [1, [2]]") is #raw("true"); #raw("{a: 1, b: 2} == {b: 2, a: 1}") is #raw("true")).
- #strong[Functions/closures] compare by identity.

== 5.3 Logical Operators & Ternary

- #raw("!x") returns #raw("true") iff #raw("x") is falsy.
- #raw("a && b") and #raw("a || b") #strong[short-circuit] and always yield a #raw("boolean") (#raw("true") or #raw("false")), never one of their operand values (D16).
- #raw("cond ? thenExpr : elseExpr") evaluates #raw("cond"), then evaluates #strong[only] the selected branch.

== 5.4 Assignment & Compound Assignment

- Simple assignment #raw("name = expr") requires #raw("name") to be declared, mutable (not #raw("const"), not a function declaration, not an import), and evaluates to the assigned value (#raw("a = b = 5") is valid).
- Compound assignment #raw("x op= e") (for #raw("+ - * / %")) evaluates equivalently to #raw("x = x op e").
- #strong[Element and property assignment] (#raw("a[i] = v"), #raw("o.key = v"), #raw("a[i][j] = v"), #raw("o.list[0] += 1")):
  - The root target must be a mutable variable (#raw("f()[0] = 1") is a compile-time error).
  - It is permitted only as a #strong[statement] (expression statement or #raw("for") increment), never nested inside a value expression (#raw("x = (a[0] = 1)") is a compile-time error).
  - Keys/indices in nested writes are evaluated once from outer to inner.
  - Writing to an array at index #raw("len(a)") appends; any index outside #raw("0..len(a)") or non-integer index raises a runtime error.
  - Assigning into a string raises a runtime error.
  - Updating a nested element replaces the root variable's copy without mutating any other variable referencing the old container.

== 5.5 Indexing & Member Access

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

== 5.6 Calls & Compile-Time Resolution

- Maximum #strong[255] positional arguments per call (including #raw("callApply")).
- Calls are resolved at compile time (D3): calling an undeclared name or passing the wrong argument count to a built-in/host call fails compilation.
- Precedence for name lookup: local/parameter variable → enclosing upvalue → global variable → user function declaration → built-in/host registry.
- Top-level function declarations are #strong[hoisted] across the entire file (D2).
- Function expressions and closures may be called through any expression (#raw("fns[0](x)"), #raw("handlers.save(x)")).

#v(4pt)

= 6. Scope, Closures, Decorators & Modules

== 6.1 Lexical Scoping & #raw("const")

- Every #raw("{ ... }") block, function body, #raw("try") block, and #raw("for") loop opens a new lexical scope.
- Redeclaring the same identifier in the same scope is a compile-time error.
- Inner declarations shadow outer declarations (linters flag shadowing with #raw("no-shadow")).
- Top-level #raw("var") / #raw("const") declarations outside any block, function, or #raw("try") are #strong[globals] (D1). Functions may read/write globals declared anywhere in the file; top-level code must declare globals before referencing them.
- #raw("const") requires an initializer and forbids reassignment as well as element/property writes (#raw("const a = [1]; a[0] = 2;") is a compile-time error).

== 6.2 Closures & Upvalues

- Nested #raw("function") declarations and anonymous/named #raw("function(...) { ... }") expressions capture enclosing locals as Lua-style shared #strong[upvalues].
- Upvalues are closed automatically when blocks, loops, functions, or #raw("try") blocks exit or unwind.
- #raw("for...of") creates a fresh per-iteration binding so closures created inside the loop capture distinct values.
- Named function expressions bind their name inside their own body only (enabling recursion without polluting the outer scope).

== 6.3 Decorators

- Decorators precede #raw("function") declarations (top-level, nested, or #raw("export")ed).
- Multiple decorator expressions are evaluated #strong[top-to-bottom] and applied #strong[bottom-to-top] (innermost decorator wraps first).
- A decorator receives #raw("(fn)") or #raw("(fn, ctx)") where #raw("ctx") is:

#raw("{\n  __pulsarDecoratorContext: true,\n  kind: \"function\",\n  name: string,\n  params: string[],\n  restParam: string | nil,\n  arity: number,\n  variadic: boolean\n}", block: true)

- Returning #raw("nil") from a decorator preserves the original #raw("fn"). Decorated bindings are immutable.
- Core built-in decorators available without import (unless shadowed): #raw("@handler") / #raw("@handler(name)"), #raw("@on(event)"), #raw("@deprecated") / #raw("@deprecated(message)").

== 6.4 Build-Time Modules (#raw("import") / #raw("export"))

- #raw("import") and #raw("export") are allowed only at module top level.
- Modules are resolved and linked at compile time by #raw("Linker.ts") into a single bytecode chunk.
- Dependencies execute once in topological post-order before the entry module.
- Import cycles, missing files, missing exports, and assigning to imported bindings are compile-time errors.
- Multi-file #raw("sources") and #raw("fileMap") metadata preserve original filenames and line numbers inside runtime stack traces.

#v(4pt)

= 7. Error Model, Limits & Execution Semantics

== 7.1 Error Categories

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

== 7.2 Caught Error Object (D7)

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

== 7.3 Catchable vs. Uncatchable Conditions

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

== 7.4 Resource Limits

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

= 8. Bytecode v4, #raw(".puls.decomp") & Runtime Hooks

== 8.1 Bytecode JSON Format (Version 4)

#raw("{\n  \"format\": \"pulsarscript-bytecode\",\n  \"version\": 4,\n  \"compiler\": \"pulsarscript 1.3.0\",\n  \"sourceHash\": \"sha256:...\",\n  \"constants\": [],\n  \"code\": [],\n  \"functions\": [\n    {\n      \"name\": \"main\",\n      \"address\": 0,\n      \"arity\": 0,\n      \"locals\": 0,\n      \"variadic\": false,\n      \"upvalues\": [],\n      \"selfSlot\": null,\n      \"localNames\": []\n    }\n  ],\n  \"lineMap\": [],\n  \"sources\": [],\n  \"fileMap\": []\n}", lang: "json", block: true)

- #strong[53 opcodes (#raw("0..52")):] defined identically in #raw("Bytecode.ts") and #raw("vm/vm.go") (verified by #raw("vm/opcodes_test.go")).
- #strong[Operand counts:]
  - #raw("2") operands: #raw("CALL") (addr, argc), #raw("HOST_CALL") (constIdx, argc)
  - #raw("1") operand: #raw("CONST"), #raw("DEFINE_GLOBAL"), #raw("GET_GLOBAL"), #raw("SET_GLOBAL"), #raw("GET_LOCAL"), #raw("SET_LOCAL"), #raw("JUMP"), #raw("JUMP_IF_FALSE"), #raw("ENTER_BLOCK"), #raw("EXIT_BLOCK"), #raw("TRY_PUSH"), #raw("NEW_ARRAY"), #raw("NEW_OBJECT"), #raw("INDEX_GET"), #raw("INDEX_SET"), #raw("FUNC"), #raw("CALL_VALUE"), #raw("CLOSURE"), #raw("GET_UPVALUE"), #raw("SET_UPVALUE"), #raw("CLOSE_UPVALUE")
  - #raw("0") operands: all remaining opcodes (including #raw("CALL_APPLY"), #raw("RETURN"), #raw("HALT"), #raw("YIELD"), #raw("SLEEP"), #raw("EMIT_EVENT"), #raw("POLL_EVENT"))
- #strong[Compatibility:] The Go VM loads versions #strong[0 through 4] and rejects unknown/future format versions. Load-time #raw("VerifyModule") validates every opcode, operand count, function target, upvalue index, and #raw("HOST_CALL") registry entry/arity before execution.

== 8.2 #raw(".puls.decomp") Decompiled Format

Generated by #raw("vm.DisassembleStructured(mod)") and #raw("vm.FormatDecomp(meta, d)") directly from compiled bytecode (no original #raw(".puls") source required):

#raw("// @format pulsarscript-decomp/1\n// @app MyApp\n// @version 1.0.0\n// @bytecodeHash sha256:...\n// @compiler pulsarscript 1.3.0\n\n// @constants\n//   [0] (string) registerHandler\n\n// @fn formatResult addr=12 end=24 arity=1 locals=2 retIPs=[20,23] exported=true\nfn formatResult(v) {\n  // 0012: GET_LOCAL 0 ; v\n  ...\n  // 0020: RETURN\n  return v;\n}", block: true)

Each function header records exact bytecode #raw("addr"), #raw("end"), #raw("arity"), #raw("locals"), and #raw("retIPs") (#raw("OpReturn") offsets).

== 8.3 VM Function Hook Semantics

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
