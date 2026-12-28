# PulsarScript Language Reference Manual

**Version:** PulsarScript v1.3 (`SPEC.md` v1.0, Bytecode v4)  
**Scope:** This manual is strictly normative. It catalogs PulsarScript's lexical rules, grammar, type system, primitive semantics, side effects, scoping, error model, limits, bytecode format, and runtime extension contracts so compiler authors, VM implementers, and experienced developers agree on exact behavior.

New to PulsarScript? Start with the [Getting-Started Guide & Tutorials](./getting-started.md) and [First-App Guide](./first-app-guide.md) before reading this specification.

---

## 1. Authority & Runtimes

- **Executable specification:** [`SPEC.md`](../SPEC.md) defines the language contract; the conformance suite in `tests/conformance/` (312+ `.puls` / `.expected` cases) is its executable truth. Every language rule change updates both `SPEC.md` and `tests/conformance/`.
- **Host/built-in registry:** [`vm/hostapi.json`](../vm/hostapi.json) is the single source of truth for all 100 callable functions (80 `core` + 20 `host`).
- **Runtimes covered:**

| Runtime | Implementation | Role |
| --- | --- | --- |
| `vm` | `compile.ts` (or `pulsarc`) → Bytecode JSON → Go VM (`vm/`, `vm/cmd/vmrun`, `pulsaros-api`) | Production runtime; executes PulsarOS app backend scripts and WASM sandbox |
| `interp` | `Lexer` → `Parser` → `SemanticAnalyzer` → `Interpreter` (`repl.ts`, `host.ts`) | Development runtime (REPL, TypeScript embedding) |

---

## 2. Lexical Structure

### 2.1 Source Encoding & File Extensions

- Source files are **UTF-8** and read as a complete unit.
- Canonical source extension: **`.puls`** (`.poo` is deprecated and compiles with a warning).
- Compiled app package extension: **`.pulsar`** (`.app` is legacy and still read).
- Decompiled bytecode extension: **`.puls.decomp`** (MIME type `text/x-pulsarscript-decomp; charset=utf-8`).

### 2.2 Whitespace, Line Tracking & Comments

- Space (` `), tab (`\t`), carriage return (`\r`), and newline (`\n`) separate tokens.
- Newlines advance the 1-based line counter tracked in diagnostics and bytecode `lineMap`.
- Single-line comments start with `//` and extend to end of line.
- Block comments use `/* ... */` and **do not nest**. An unterminated block comment is a lexical error.

### 2.3 Keywords & Contextual Identifiers

Reserved keywords (cannot be used as identifiers):

```text
var       const     function  return    if        else
while     for       break     continue  print     try
catch     true      false     nil       import    export
```

Contextual identifiers (special only in specific syntactic positions; valid identifiers everywhere else):

- `of` — in `for (var x of expr)` / `for (const x of expr)`
- `from` — in `import { ... } from "specifier";`
- `as` — in `import { a as b }` / `export { a as b }`

### 2.4 Identifiers

An identifier begins with an ASCII letter (`A-Z`, `a-z`) or `_`, followed by zero or more ASCII letters, digits (`0-9`), or `_`. Identifiers are case-sensitive.

### 2.5 Numeric Literals

All numbers are IEEE-754 double-precision floating-point values (`float64`).

| Form | Examples | Notes |
| --- | --- | --- |
| Decimal integer | `0`, `42`, `1000` | No leading-zero octal syntax |
| Decimal fraction | `3.25`, `0.5`, `.5` | Trailing dot (`1.`) is **not** a number (lexes as `1` then `.`) |
| Scientific notation | `1e3`, `1.5e-2`, `1E+4` | Optional `+` or `-` in exponent |
| Hexadecimal integer | `0xff`, `0x10AB` | Prefix `0x` / `0X` followed by hex digits |

Unsupported forms (lexical/parse errors): octal literals (`0o77`), binary literals (`0b101`), numeric separators (`1_000`).

### 2.6 String & Template Literals

- **Double-quoted strings** `"..."` and **backtick template literals** `` `...` `` may span multiple lines.
- **Supported escape sequences in both forms:**
  - `\n` (U+000A), `\t` (U+0009), `\r` (U+000D), `\\` (backslash), `\"` (double quote)
  - `\u{X...}` — 1 to 6 hex digits encoding a valid Unicode scalar value `0x0..0x10FFFF`, excluding UTF-16 surrogates (`0xD800..0xDFFF`).
- **Additional template literal escapes:** `` \` `` (backtick) and `\$` (literal `$` before `{`). A bare `$` not followed by `{` needs no escape.
- **Invalid escapes:** Any other escape sequence (such as `\q`, `\'`, `\$` inside `"..."`, or `` \` `` inside `"..."`) is a lexical error.
- **Interpolation:** `${expr}` inside template literals accepts arbitrary expressions (including nested templates and object literals). Parts are evaluated strictly left-to-right and concatenated using canonical stringification (§4.3).
- **Not supported:** Single-quoted string literals (`'...'`) and tagged templates.
- Unterminated strings, template literals, or Unicode escapes are lexical errors.

### 2.7 Operators & Punctuation

```text
+   -   *   /   %   !   =   +=  -=  *=  /=  %=
==  !=  <   <=  >   >=  &&  ||  ?   :
(   )   {   }   [   ]   .   ... ,   ;   @
```

There is no `++`, `--`, `switch`, `do...while`, `let`, or arrow-function `=>` syntax. Any unrecognized character produces a lexical error (`Unexpected character`).

---

## 3. Formal Grammar Summary (EBNF)

```ebnf
program        = { import_decl | export_decl | statement } EOF ;

import_decl    = "import" "{" import_list "}" "from" STRING ";" ;
import_list    = import_spec { "," import_spec } [ "," ] ;
import_spec    = IDENT [ "as" IDENT ] ;

export_decl    = "export" ( var_decl | const_decl | func_decl | "{" export_list "}" ";" ) ;
export_list    = export_spec { "," export_spec } [ "," ] ;
export_spec    = IDENT [ "as" IDENT ] ;

statement      = var_decl | const_decl | func_decl
               | if_stmt | while_stmt | for_stmt | for_of_stmt
               | return_stmt | break_stmt | continue_stmt
               | print_stmt | try_stmt | block | expr_stmt ;

var_decl       = "var" IDENT [ "=" expr ] ";" ;
const_decl     = "const" IDENT "=" expr ";" ;
func_decl      = { decorator } "function" IDENT "(" [ param_list ] ")" block ;
param_list     = IDENT { "," IDENT } [ "," "..." IDENT ]
               | "..." IDENT ;
decorator      = "@" postfix_expr ;   (* @ident, @a.b, @f(args), @f(a)(b), @(expr) *)

block          = "{" { statement } "}" ;
if_stmt        = "if" "(" expr ")" statement [ "else" statement ] ;
while_stmt     = "while" "(" expr ")" statement ;
for_stmt       = "for" "(" ( var_decl | expr_stmt | ";" ) [ expr ] ";" [ expr ] ")" statement ;
for_of_stmt    = "for" "(" ( "var" | "const" ) IDENT "of" expr ")" statement ;
return_stmt    = "return" [ expr ] ";" ;
break_stmt     = "break" ";" ;
continue_stmt  = "continue" ";" ;
print_stmt     = "print" "(" expr ")" ";" ;
try_stmt       = "try" block "catch" [ "(" IDENT ")" ] block ;
expr_stmt      = expr ";" ;
```

### 3.1 Statement Terminators

Statements end with `;` **except** block statements (`{ ... }`), `if`, `while`, `for`, `function`, and `try`.

### 3.2 Operator Precedence & Associativity (Lowest to Highest)

| Precedence | Operators | Associativity | Notes |
| --- | --- | --- | --- |
| 1 | `=` `+=` `-=` `*=` `/=` `%=` | right | Element/property assignment is statement-only (§5.4) |
| 2 | `? :` | right | Evaluates only the chosen branch |
| 3 | `\|\|` | left | Short-circuits; always returns boolean |
| 4 | `&&` | left | Short-circuits; always returns boolean |
| 5 | `==` `!=` | left | No coercion; structural equality for containers |
| 6 | `<` `<=` `>` `>=` | left | Numbers or code-point strings only |
| 7 | `+` `-` | left | `+` concatenates when either operand is a string |
| 8 | `*` `/` `%` | left | Division/modulo by zero is a runtime error |
| 9 | `!` `-` | right | Unary logical negation and numeric negation |
| 10 | `f(args)` `x[k]` `o.key` | left | Calls (max 255 args), indexing, member lookup |
| 11 | literals, templates, `function(...) { ... }`, `IDENT`, `( expr )`, `[ ... ]`, `{ ... }` | — | Primary expressions |

---

## 4. Type System, Primitives & Representation

### 4.1 Runtime Types

| Type | Example Literal | `typeOf(v)` | Representation & Semantics |
| --- | --- | --- | --- |
| `number` | `42`, `3.25`, `0xff` | `"number"` | IEEE-754 binary64 (`float64`). Includes `NaN`, `Infinity`, `-Infinity`, `-0`. |
| `string` | `"hello"`, `` `hi ${x}` `` | `"string"` | Immutable UTF-8 text. Indexing and string lengths count **Unicode code points**. |
| `boolean` | `true`, `false` | `"boolean"` | Logical truth values. |
| `nil` | `nil` | `"nil"` | Absence of value. Uninitialized `var`s and functions without `return` yield `nil`. |
| `array` | `[1, "a", true]` | `"array"` | Ordered sequence of heterogeneous values. Immutable value semantics (D15). |
| `object` | `{a: 1, b: "x"}` | `"object"` | Map of string keys to arbitrary values. Duplicate literal keys keep the last value. |
| `function` | `function(x) { ... }` | `"function"` | First-class declared function or closure capturing lexical upvalues. |

Built-in and host functions are **not** first-class values (`typeOf` cannot be applied to them as bare identifiers; use `function` wrappers if passing a callback).

### 4.2 Truthiness

Only **`nil`** and **`false`** are falsy. Every other value — including `0`, `-0`, `NaN`, `""`, `[]`, and `{}` — is **truthy**.

### 4.3 Canonical Stringification

`print(v)`, `string(v)`, `concat(...)`, template interpolation, and string `+` all use one canonical representation:

- **Numbers:** JavaScript `Number.prototype.toString` rules — shortest round-tripping decimal form for `1e-6 <= |x| < 1e21` (e.g., `5`, `3.5`, `0.30000000000000004`), scientific notation outside that range (`1e+21`, `1e-7`), `-0` renders as `"0"`, and non-finite values render as `"NaN"`, `"Infinity"`, `"-Infinity"`.
- **Booleans:** `"true"` or `"false"`.
- **Nil:** `"nil"`.
- **Strings:** Unquoted text when printed directly; JSON-escaped quoted strings when nested inside arrays or objects.
- **Arrays:** `"[e1, e2]"` separated by `", "`; empty array is `"[]"`.
- **Objects:** `"{k: v}"` with keys sorted in ascending code-unit order. Identifier keys print bare (`a: 1`); non-identifier keys are JSON-quoted (`"with space": 1`). Empty object is `"{}"`.
- **Functions:** `"<fn name>"` or `"<fn anonymous>"`.

### 4.4 Value Semantics & Copy-on-Write Persistence (D15)

Arrays and objects strictly obey **value semantics**: no operation mutates an existing array or object observed through another variable.

- Built-ins such as `arrayPush`, `arrayConcat`, `objSet`, and `objDelete` return new values; callers must assign the return value.
- `arrayPop(a)` returns the last element (or `nil`) and leaves `a` unchanged.
- In the Go VM, arrays and objects are backed by Conchon–Filliâtre persistent copy-on-write (CoW) handles so unshared linear updates (`a[len(a)] = v`, `o[k] = v`) run in amortized O(1) time without cloning the entire container, while any prior snapshot remains immutable.

---

## 5. Expressions, Evaluation Order & Side Effects

### 5.1 Arithmetic

- `+`, `-`, `*`, `/` operate on two numbers with IEEE-754 semantics, except **division by zero is a catchable runtime error**.
- `%` computes remainder with the sign of the dividend (`-7 % 3 == -1`, `7.5 % 2 == 1.5`). **Modulo by zero is a catchable runtime error**.
- Unary `-` requires a number.
- **`+` concatenation rule (D6):** If either operand of `+` is a string, the other operand is converted via canonical stringification (§4.3) and concatenated. Because `+` is left-associative, `1 + 2 + "x"` evaluates to `"3x"`, while `"x" + 1 + 2` evaluates to `"x12"`.
- Any other arithmetic on non-numbers (e.g., `true + 1`, `-"1"`) raises a catchable runtime error.

### 5.2 Comparison & Equality

- `<`, `<=`, `>`, `>=` compare either two **numbers** or two **strings** (lexicographically by Unicode code point, ensuring astral code points like `"\u{1F600}"` sort after `"\u{FFFF}"` identically across Go UTF-8 and JS runtimes). Comparing mixed types (`"1" < 2`) or other types raises a catchable runtime error.
- `==` and `!=` perform **no type coercion**: `1 == "1"` is `false`, `nil == false` is `false`.
- **Arrays and objects** compare structurally and recursively by content (`[1, [2]] == [1, [2]]` is `true`; `{a: 1, b: 2} == {b: 2, a: 1}` is `true`).
- **Functions/closures** compare by identity.

### 5.3 Logical Operators & Ternary

- `!x` returns `true` iff `x` is falsy.
- `a && b` and `a || b` **short-circuit** and always yield a `boolean` (`true` or `false`), never one of their operand values (D16).
- `cond ? thenExpr : elseExpr` evaluates `cond`, then evaluates **only** the selected branch.

### 5.4 Assignment & Compound Assignment

- Simple assignment `name = expr` requires `name` to be declared, mutable (not `const`, not a function declaration, not an import), and evaluates to the assigned value (`a = b = 5` is valid).
- Compound assignment `x op= e` (for `+ - * / %`) evaluates equivalently to `x = x op e`.
- **Element and property assignment** (`a[i] = v`, `o.key = v`, `a[i][j] = v`, `o.list[0] += 1`):
  - The root target must be a mutable variable (`f()[0] = 1` is a compile-time error).
  - It is permitted only as a **statement** (expression statement or `for` increment), never nested inside a value expression (`x = (a[0] = 1)` is a compile-time error).
  - Keys/indices in nested writes are evaluated once from outer to inner.
  - Writing to an array at index `len(a)` appends; any index outside `0..len(a)` or non-integer index raises a runtime error.
  - Assigning into a string raises a runtime error.
  - Updating a nested element replaces the root variable's copy without mutating any other variable referencing the old container.

### 5.5 Indexing & Member Access

| Container `x` | Key `k` | Result |
| --- | --- | --- |
| `array` | integer number | Element at `k`; out-of-bounds (`< 0` or `>= len(x)`) is a runtime error |
| `string` | integer number | Single Unicode code-point string at `k`; out-of-bounds is a runtime error |
| `object` | string | Property value, or `nil` if key does not exist |

`o.key` is syntactic sugar for `o["key"]` on objects only. Indexing `nil`, numbers, booleans, or functions, or using a non-integer array/string index or non-string object key, raises a catchable runtime error.

### 5.6 Calls & Compile-Time Resolution

- Maximum **255** positional arguments per call (including `callApply`).
- Calls are resolved at compile time (D3): calling an undeclared name or passing the wrong argument count to a built-in/host call fails compilation.
- Precedence for name lookup: local/parameter variable → enclosing upvalue → global variable → user function declaration → built-in/host registry.
- Top-level function declarations are **hoisted** across the entire file (D2).
- Function expressions and closures may be called through any expression (`fns[0](x)`, `handlers.save(x)`).

---

## 6. Scope, Closures, Decorators & Modules

### 6.1 Lexical Scoping & `const`

- Every `{ ... }` block, function body, `try` block, and `for` loop opens a new lexical scope.
- Redeclaring the same identifier in the same scope is a compile-time error.
- Inner declarations shadow outer declarations (linters flag shadowing with `no-shadow`).
- Top-level `var` / `const` declarations outside any block, function, or `try` are **globals** (D1). Functions may read/write globals declared anywhere in the file; top-level code must declare globals before referencing them.
- `const` requires an initializer and forbids reassignment as well as element/property writes (`const a = [1]; a[0] = 2;` is a compile-time error).

### 6.2 Closures & Upvalues

- Nested `function` declarations and anonymous/named `function(...) { ... }` expressions capture enclosing locals as Lua-style shared **upvalues**.
- Upvalues are closed automatically when blocks, loops, functions, or `try` blocks exit or unwind.
- `for...of` creates a fresh per-iteration binding so closures created inside the loop capture distinct values.
- Named function expressions bind their name inside their own body only (enabling recursion without polluting the outer scope).

### 6.3 Decorators

- Decorators precede `function` declarations (top-level, nested, or `export`ed).
- Multiple decorator expressions are evaluated **top-to-bottom** and applied **bottom-to-top** (innermost decorator wraps first).
- A decorator receives `(fn)` or `(fn, ctx)` where `ctx` is:
  ```text
  {
    __pulsarDecoratorContext: true,
    kind: "function",
    name: string,
    params: string[],
    restParam: string | nil,
    arity: number,
    variadic: boolean
  }
  ```
- Returning `nil` from a decorator preserves the original `fn`. Decorated bindings are immutable.
- Core built-in decorators available without import (unless shadowed): `@handler` / `@handler(name)`, `@on(event)`, `@deprecated` / `@deprecated(message)`.

### 6.4 Build-Time Modules (`import` / `export`)

- `import` and `export` are allowed only at module top level.
- Modules are resolved and linked at compile time by `Linker.ts` into a single bytecode chunk.
- Dependencies execute once in topological post-order before the entry module.
- Import cycles, missing files, missing exports, and assigning to imported bindings are compile-time errors.
- Multi-file `sources` and `fileMap` metadata preserve original filenames and line numbers inside runtime stack traces.

---

## 7. Error Model, Limits & Execution Semantics

### 7.1 Error Categories

| Kind | Phase | Catchable? | Behavior |
| --- | --- | --- | --- |
| Lexical | Lexer | No | Compilation fails (unexpected char, unterminated string/comment/Unicode escape) |
| Syntax | Parser | No | Compilation fails; parser recovers to report multiple syntax errors in one pass (D13) |
| Semantic | SemanticAnalyzer | No | Compilation fails (undefined/duplicate var, unknown function, wrong arity, unreachable code, `break`/`continue` outside loop, import cycles) |
| Runtime | VM / Interpreter | Yes (unless listed below) | Unwinds call frames to nearest `try { ... } catch (e) { ... }` |

### 7.2 Caught Error Object (D7)

Inside `catch (e)`:

| Field | Type | Description |
| --- | --- | --- |
| `kind` | `string` | `"runtime"` |
| `line` | `number \| nil` | 1-based source line of the failing instruction (D18), or `nil` if no line map |
| `message` | `string` | Human-readable error message (text differs between runtimes; do not branch on it) |
| `stack` | `array` | Innermost-first call frame strings (e.g., `["inner (util.puls:2)", "<script> (main.puls:6)"]`) |

`return` inside a `try` block exits the enclosing function cleanly without triggering `catch` and pops any stale exception handlers (D19).

### 7.3 Catchable vs. Uncatchable Conditions

| Condition | Catchable? |
| --- | --- |
| Type error, division/modulo by zero, out-of-bounds index | Yes |
| Unknown host call at runtime, denied capability, `assert()` failure | Yes |
| Call stack overflow (`MaxCallDepth`), value stack overflow (`MaxStackDepth`) | Yes |
| Error returned by host when resuming an async suspension | Yes |
| Step budget exceeded (`ErrStepBudgetExceeded`) | **No** |
| Time budget exceeded (`ErrTimeBudgetExceeded`) | **No** |
| Memory / heap / string / collection limit exceeded (`ErrMemoryLimit`) | **No** |
| Yield (`ErrYielded` / `sleep`) and async suspension (`ErrSuspended`) | **No** |

### 7.4 Resource Limits

| Limit | `DefaultVMConfig` (`vmrun`/REPL) | `RPCVMConfig` (Go VM) | `ServiceVMConfig` (Go VM) |
| --- | --- | --- | --- |
| `MaxCallDepth` | `256` | `256` | `256` |
| `MaxStackDepth` | `1024` | `1024` | `1024` |
| `MaxSteps` | `10,000,000` | `250,000` | `10,000,000` |
| `MaxDuration` | `10 s` | `1.5 s` | `10 s` |
| `MaxStringBytes` | `16 MiB` | `1 MiB` | `4 MiB` |
| `MaxCollectionLen` | `1,000,000` | `100,000` | `100,000` |
| `MaxHeapCount` | `1,000,000` | `250,000` | `500,000` |
| `MaxMemoryBytes` | `256 MiB` | `16 MiB` | `64 MiB` |

Note: Callbacks invoked synchronously inside `arrayMap`, `arrayFilter`, `arrayReduce`, `arrayFind`, and `arraySort` share the caller's step, time, and memory budgets and **cannot** yield, sleep, or suspend.

---

## 8. Bytecode v4, `.puls.decomp` & Runtime Hooks

### 8.1 Bytecode JSON Format (Version 4)

```json
{
  "format": "pulsarscript-bytecode",
  "version": 4,
  "compiler": "pulsarscript 1.3.0",
  "sourceHash": "sha256:...",
  "constants": [],
  "code": [],
  "functions": [
    {
      "name": "main",
      "address": 0,
      "arity": 0,
      "locals": 0,
      "variadic": false,
      "upvalues": [],
      "selfSlot": null,
      "localNames": []
    }
  ],
  "lineMap": [],
  "sources": [],
  "fileMap": []
}
```

- **53 opcodes (`0..52`):** defined identically in `Bytecode.ts` and `vm/vm.go` (verified by `vm/opcodes_test.go`).
- **Operand counts:**
  - `2` operands: `CALL` (addr, argc), `HOST_CALL` (constIdx, argc)
  - `1` operand: `CONST`, `DEFINE_GLOBAL`, `GET_GLOBAL`, `SET_GLOBAL`, `GET_LOCAL`, `SET_LOCAL`, `JUMP`, `JUMP_IF_FALSE`, `ENTER_BLOCK`, `EXIT_BLOCK`, `TRY_PUSH`, `NEW_ARRAY`, `NEW_OBJECT`, `INDEX_GET`, `INDEX_SET`, `FUNC`, `CALL_VALUE`, `CLOSURE`, `GET_UPVALUE`, `SET_UPVALUE`, `CLOSE_UPVALUE`
  - `0` operands: all remaining opcodes (including `CALL_APPLY`, `RETURN`, `HALT`, `YIELD`, `SLEEP`, `EMIT_EVENT`, `POLL_EVENT`)
- **Compatibility:** The Go VM loads versions **0 through 4** and rejects unknown/future format versions. Load-time `VerifyModule` validates every opcode, operand count, function target, upvalue index, and `HOST_CALL` registry entry/arity before execution.

### 8.2 `.puls.decomp` Decompiled Format

Generated by `vm.DisassembleStructured(mod)` and `vm.FormatDecomp(meta, d)` directly from compiled bytecode (no original `.puls` source required):

```text
// @format pulsarscript-decomp/1
// @app MyApp
// @version 1.0.0
// @bytecodeHash sha256:...
// @compiler pulsarscript 1.3.0

// @constants
//   [0] (string) registerHandler

// @fn formatResult addr=12 end=24 arity=1 locals=2 retIPs=[20,23] exported=true
fn formatResult(v) {
  // 0012: GET_LOCAL 0 ; v
  ...
  // 0020: RETURN
  return v;
}
```

Each function header records exact bytecode `addr`, `end`, `arity`, `locals`, and `retIPs` (`OpReturn` offsets).

### 8.3 VM Function Hook Semantics

`vm.AddHook(FunctionHook)` attaches deterministic runtime interceptions keyed by function start address:

| Hook Point | Invocation Timing | Hook Signature / Behavior |
| --- | --- | --- |
| `before` | Before pushing target frame | Receives `(argsArray)`. If it returns an `array`, replaces call arguments; otherwise keeps original args. |
| `after` | At `OpReturn` (optionally filtered by `ReturnIP`) | Receives `(returnValue, argsArray)` (or `(returnValue)` if arity is 1). Returns replacement return value. |
| `replace` | Instead of entering target frame | Receives `(origFn, argsArray)`. Calling `callApply(origFn, args)` invokes the next hook or unhooked original body with re-entrancy guards so hooks never loop infinitely. |

- Hooks execute under the **exact same** `HostCallbacks` (capability boundaries), step budget, wall-time budget, memory/heap caps, and call-depth limit as the target VM.
- Ordering for the same target and point is deterministic: `(Priority ASC, registrationSeq ASC, ID ASC)`.
- When no hooks are registered (`len(vm.hooks) == 0`), `callFunctionValue` and `OpReturn` execute zero extra allocations.
