# AI Coding Agent Guide for PulsarScript

This guide helps AI coding agents generate valid, idiomatic, sandbox-safe **PulsarScript v1.3** (`SPEC v1.0`, **Bytecode v4**) applications on the first attempt.

- **Machine-readable index**: `/llms.txt` and `/llms-full.txt`
- **Version contract**: `/schemas/version-metadata.json`
- **Full API registry (100 functions)**: `/schemas/hostapi.json` & `/schemas/stdlib.json`
- **AppManifest JSON Schema**: `/schemas/app-manifest.schema.json`
- **Runtime budgets & limits**: `/schemas/runtime-limits.json`
- **Error reference**: `./errors.md` (`/docs/errors`)

---

## 1. Three-Layer Mental Model

1. **Language (`SPEC.md`)**: JavaScript-inspired syntax with strict value semantics (`D15`), `nil` (no `null`/`undefined`), explicit falsiness (`nil` and `false` only), first-class closures, `@decorator` annotations, and `import`/`export` modules.
2. **Compiler & Tooling**: `Linker.ts` → `Parser.ts` → `SemanticAnalyzer.ts` → `BytecodeCompiler.ts` emits portable Bytecode v4 JSON. `bun run fmt`, `bun run lint`, and `bun run compile -- -g -s` validate syntax, arity, and `AppManifest.json` capabilities before runtime.
3. **Go VM Runtime (`vm/`)**: Loads Bytecode v0–v4, verifies every opcode and `HOST_CALL` via `VerifyModule`, backs collections with Copy-on-Write handles, and executes inside capability-gated host bridges with uncatchable CPU, time, and memory budgets.

---

## 2. Critical JavaScript → PulsarScript Differences

Most AI-generated PulsarScript bugs come from assuming JavaScript semantics. Check every generated file against these rules:

### Rule 1: Only `nil` and `false` are falsy (`0` and `""` are TRUTHY!)

Invalid (JS habit — infinite loop or wrong branch in PulsarScript):

```text
var items = [];
if (!len(items)) {       // WRONG: !0 is false because 0 is truthy!
  print("empty");
}
var s = "";
if (s) {                 // WRONG: "" is truthy!
  print("non-empty");
}
```

Valid:

```puls
var items = [];
if (len(items) == 0) {
  print("empty");
}

var s = "";
if (s != "") {
  print("non-empty");
} else {
  print("blank string");
}
```

### Rule 2: Use `nil`, never `null` or `undefined`

`null` and `undefined` are undeclared variables in PulsarScript. Uninitialized `var x;`, missing object properties (`obj.missing`), and functions without `return` evaluate to `nil`.

```puls
var cfg = { port: 8080 };
var host = cfg.host != nil ? cfg.host : "localhost";
print(`${host}:${cfg.port}`);
```

### Rule 3: Excluded JS/C-family Syntax

Do **NOT** emit:
- `let` (use `var` or `const`)
- `++` or `--` (use `i += 1` or `i = i + 1`)
- `switch` or `do...while` (use `if / else if / else`, `?:`, `while`, `for`, or `for...of`)
- Arrow functions `(x) => x + 1` (use `function(x) { return x + 1; }`)
- `class`, `new`, `this`, `async`/`await`, `throw`, regex `/abc/`, or single-quoted strings `'abc'`
- Trailing rest/spread in array/object literals (`[...a]` is invalid; use `arrayConcat(a, b)` or `objMerge(a, b)`)
- Dynamic `import()` or `eval()`

Valid equivalents:

```puls
const nums = [1, 2, 3, 4];
var doubled = arrayMap(nums, function(n) {
  return n * 2;
});
var sum = 0;
for (var i = 0; i < len(doubled); i += 1) {
  sum += doubled[i];
}
print(sum);
```

### Rule 4: No Methods on Values — Use Free Core Functions

Values have **no methods** (`arr.length`, `arr.map()`, `str.trim()`, `JSON.stringify()` do not exist). Use the free functions in `vm/hostapi.json`:

| JS Habit (Invalid) | PulsarScript Equivalent (Valid) |
| --- | --- |
| `arr.length`, `str.length` | `len(arr)`, `arrayLen(arr)`, `len(str)` |
| `arr.push(x)` | `arr = arrayPush(arr, x);` or `arr[len(arr)] = x;` |
| `arr.map(fn)` / `.filter(fn)` / `.reduce(fn, init)` | `arrayMap(arr, fn)` / `arrayFilter(arr, fn)` / `arrayReduce(arr, fn, init)` |
| `str.trim()` / `.toUpperCase()` / `.split(",")` | `trim(str)` / `toUpper(str)` / `split(str, ",")` |
| `Object.keys(o)` / `JSON.stringify(v)` | `objKeys(o)` / `jsonStringify(v)` |

### Rule 5: Built-ins & Host Functions Are Not First-Class Values

You cannot pass a built-in name like `string` or `trim` directly as a callback value. Wrap it in a `function(...)`:

Invalid:

```text
var labels = arrayMap([1, 2, 3], string);
```

Valid:

```puls
var labels = arrayMap([1, 2, 3], function(n) {
  return string(n);
});
print(labels);
```

### Rule 6: D15 Value Semantics (Assign Updates Back to the Root Variable)

Arrays and objects behave as immutable value snapshots logically (backed by CoW in the Go VM):
- `arrayPush`, `arraySlice`, `objSet`, `objDelete`, `objMerge` return **new values** and leave existing bindings untouched.
- Index/property assignment (`o.count += 1`, `a[len(a)] = item`) is a **statement** (never nested inside an expression) and its root must be a variable (`var`, not `const`, and not a function call like `getObj().x = 1`).

```puls
var state = { items: ["a"], count: 1 };
var snapshot = state;

state.items[len(state.items)] = "b";
state.count += 1;

print(jsonStringify(snapshot)); // {"count":1,"items":["a"]}
print(jsonStringify(state));    // {"count":2,"items":["a","b"]}
```

### Rule 7: `&&` and `||` Return Booleans, Not Operands

`a || b` evaluates to `true` or `false` — **never** `a` or `b`. Use `!= nil ? ... : ...` for defaults:

```puls
function getOrDefault(val, fallback) {
  return val != nil ? val : fallback;
}

print(getOrDefault(nil, "default"));
print(getOrDefault(0, 42)); // 0 (because 0 != nil)
```

### Rule 8: Equality (`==`) & Arithmetic

- `==` compares type and value **with no coercion** (`1 == "1"` is `false`, `nil == false` is `false`).
- Arrays and objects compare by **deep recursive contents**: `[1, [2]] == [1, [2]]` is `true`, `{a: 1, b: 2} == {b: 2, a: 1}` is `true`.
- Arithmetic (`+`, `-`, `*`, `/`, `%`) requires numbers (except `+` with a string, which converts the other operand via `string()`). Division or modulo by zero raises a catchable runtime error.

---

## 3. Modules, Decorators & Rest Parameters

- **Build-time relative imports**: Top-level only (`import { a, b as c } from "./util.puls";`, `export function ...`, `export const ...`). No circular imports; imported bindings are immutable.
- **Built-in decorators** (no import needed): `@handler` / `@handler("rpcName")`, `@on("eventName")`, `@deprecated("note")`.
- **Standard decorator library (`"pulsar:decorators"`)**: `createDecorator`, `compose`, `memoize`, `once`, `retry`, `log`, `timed`, `validate`, `catchDefault`, `handler`, `onEvent`, `deprecated`, `isDecoratorContext`.
- **Rest parameters**: Only at the trailing parameter position (`function sum(...nums)`), invoked dynamically with `callApply(fn, argsArray)`.

```puls
import { memoize, compose, createDecorator } from "pulsar:decorators";

const withPrefix = createDecorator(function(prefix) {
  return function(fn, ctx) {
    return function(...args) {
      return `${prefix}:${ctx.name}=` + string(callApply(fn, args));
    };
  };
});

@memoize(32)
function fib(n) {
  return n <= 2 ? 1 : fib(n - 1) + fib(n - 2);
}

@handler("math.fib")
@compose(withPrefix("v1"))
function handleFib(n) {
  return fib(n);
}

print(handleFib(8));
```

---

## 4. AppManifest & Capability-Safe Host Patterns

1. **Declare only needed capabilities** in `AppManifest.json` (`permissions.scopes`: `fs.read`, `fs.write`, `fs.user`, `kv`, `events`, `window`, `ipc`).
2. **Match `script.handlers` to `registerHandler` / `@handler`**: Every RPC or service handler declared in `AppManifest.json` must be registered at top level.
3. **Design for `RPCVMConfig()` budgets** (250,000 steps, 1,500 ms wall time, 16 MiB live heap, 1 MiB max string, 100k collection elements):
   - Use cursor pagination (`cursor`, `pageSize`) for batch filesystem operations rather than unbounded loops.
   - Prefer indexed appends (`arr[len(arr)] = item`) and key assignments (`obj[k] = v`) inside loops to leverage CoW O(1) updates.
   - Check `fsExists(path)` / `nil` returns cleanly and guard denominators before division.

---

## 5. Agent Verification Loop

Before delivering generated PulsarScript code, run these exact CLI checks:

```bash
# 1. Format source files canonically
bun run fmt path/to/app/scripts/*.puls

# 2. Lint for unused vars, shadowing, arity, and AppManifest.json capability scopes
bun run lint path/to/app/scripts/main.puls

# 3. Compile with source maps and debug local names
bun run compile -- -g -s path/to/app/scripts/main.puls path/to/app/scripts/main.json

# 4. Inspect registered handlers and run inside Go VM budgets
cd vm && go run ./cmd/vmrun -inspect ../path/to/app/scripts/main.json
cd vm && go run ./cmd/vmrun -cap fs.read ../path/to/app/scripts/main.json
```
