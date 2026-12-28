# Getting Started with PulsarScript

Welcome to **PulsarScript** — the small, sandboxed scripting language that powers PulsarOS app backends and runs identically in the TypeScript interpreter, the Go VM, and WebAssembly in the browser.

This guide teaches the **mental models and everyday idioms** step by step before you dive into the dry [Language Reference Manual](./language-reference.md).

---

## 1. Five Mental Models to Know First

If you come from JavaScript, Python, or Lua, keep these five rules in mind and PulsarScript will feel immediately predictable:

1. **Arrays and objects are immutable values.**  
   Built-ins like `arrayPush` and `objSet` return a *new* container — they never mutate the old one. Either reassign the result (`items = arrayPush(items, "x")`) or use element/property assignment statements (`items[len(items)] = "x";`).

2. **Only `nil` and `false` are falsy.**  
   `0`, `""`, `[]`, and `{}` are all **truthy**. Write `if (count == 0)` or `if (len(name) == 0)` instead of `if (!count)`.

3. **No surprise type coercion.**  
   `1 == "1"` is `false`, `nil == false` is `false`, and `true + 1` is a runtime error. The one deliberate convenience is `+` with a string (`"items: " + 3` → `"items: 3"`). Use `number()`, `parseInt()`, `parseFloat()`, or `toNumberOr()` when converting user input.

4. **Sandboxed by capability.**  
   All **80 core functions** (math, strings, arrays, objects, JSON, dates, random) work everywhere. The **20 host functions** (filesystem, KV store, window events, IPC) require matching scopes declared in `AppManifest.json`.

5. **Bounded execution by default.**  
   Every script runs under step, wall-time, call-depth, and memory limits. Infinite loops and runaway allocations stop cleanly with uncatchable budget errors.

---

## 2. Install & Run "Hello, World!"

### Option A: Bun + Go VM (full developer setup)

```bash
bun install
bun run repl
```

Save `hello.puls`:

```puls
var name = "Pulsar";
print(`Hello, ${name}!`);
```

Compile to Bytecode v4 JSON and run it on the Go VM:

```bash
bun run compile -- -g hello.puls hello.json
cd vm && go run ./cmd/vmrun ../hello.json
```

### Option B: Standalone `pulsarc` CLI (no Bun required)

```bash
cd vm && go run ./cmd/pulsarc run ../hello.puls
```

---

## 3. Tutorial 1: Variables, Strings, Functions & Closures

Use `var` for bindings that change and `const` for bindings that should stay fixed. Template literals use backticks with `${...}` interpolation, and functions are first-class values that capture enclosing variables as closures:

```puls
const taxRate = 0.08;

function makeCounter(start) {
  var count = start;
  return function(step) {
    count += step;
    return count;
  };
}

var inc = makeCounter(10);
print(`first: ${inc(1)}`);
print(`second: ${inc(4)}`);

var subtotal = 100;
var total = subtotal + subtotal * taxRate;
print(`Total: $${round(total * 100) / 100}`);
```

---

## 4. Tutorial 2: Arrays, Objects & Value Semantics

Work with collections using `for...of`, higher-order helpers (`arrayMap`, `arrayFilter`, `arrayReduce`, `arraySort`), and copy-on-write assignment statements:

```puls
var tasks = [
  {title: "Write spec", done: true, points: 3},
  {title: "Build VM", done: false, points: 8},
  {title: "Add docs", done: false, points: 5}
];

// Keep an immutable snapshot before modifying `tasks`.
var snapshot = tasks;
tasks[len(tasks)] = {title: "Ship v1.3", done: false, points: 2};

print(`snapshot len: ${len(snapshot)}`);
print(`tasks len: ${len(tasks)}`);

var open = arrayFilter(tasks, function(t) {
  return !t.done;
});

var sorted = arraySort(open, function(a, b) {
  return b.points - a.points;
});

var labels = arrayMap(sorted, function(t) {
  return `${t.title} (${t.points}pt)`;
});

var totalPoints = arrayReduce(open, function(sum, t) {
  return sum + t.points;
}, 0);

print(`Open tasks:\n${arrayJoin(labels, "\n")}`);
print(`Total remaining points: ${totalPoints}`);
```

Notice how `snapshot` still has length `3` even after appending to `tasks`. Because arrays and objects are values, sharing snapshots between functions is always safe.

---

## 5. Tutorial 3: Safe Parsing & Error Handling

Prefer safe parsing functions (`parseInt`, `parseFloat`, `toNumberOr`) for untrusted text, and reserve `try`/`catch` for unexpected runtime failures. Caught errors expose `{kind, line, message, stack}`:

```puls
function parsePort(raw) {
  var port = parseInt(raw, 10);
  if (port == nil || port < 1 || port > 65535) {
    return toNumberOr(raw, 8080);
  }
  return port;
}

print(parsePort("3000"));
print(parsePort("12px"));
print(parsePort("invalid"));

function divideSafe(a, b) {
  try {
    return a / b;
  } catch (e) {
    print(`error kind=${e.kind} line=${e.line} frames=${len(e.stack)}`);
    return nil;
  }
}

print(divideSafe(10, 2));
print(divideSafe(10, 0));
```

Tip: Never branch on `e.message` text — it can differ between the TypeScript interpreter and Go VM. Branch on your own return values or `e.kind`.

---

## 6. Tutorial 4: Modules & Decorators

Split reusable helpers into separate `.puls` files using `import`/`export`, and use decorators from `"pulsar:decorators"` (or the built-in `@handler` / `@on`) to wire entry points cleanly:

```puls
// math_utils.puls
export function clampPercent(n) {
  return clamp(round(n), 0, 100);
}
```

```puls
// app.puls
import { clampPercent } from "./math_utils.puls";
import { handler, memoize } from "pulsar:decorators";

@handler("normalizeScore")
@memoize(64)
function normalizeScore(raw) {
  return clampPercent(raw);
}
```

When compiling `app.puls`, `compile.ts` automatically links `math_utils.puls` and the virtual `"pulsar:decorators"` module into a single self-contained bytecode file.

---

## 7. Tutorial 5: Step Through Code with the Debugger

Compile with **`-g`** so the bytecode includes source line numbers and local variable names:

```bash
bun run compile -- -g -s hello.puls hello.json
cd vm && go run ./cmd/vmrun -debug ../hello.json
```

Inside the interactive debugger you can set line breakpoints, inspect frames/locals/globals, and step (`in`, `over`, `out`, `step`). To try debugging visually with zero setup, open the Browser Script Studio (`bun run site`) and click **Debug**.

---

## 8. Where to Go Next

- **[Build Your First PulsarOS App: Disk Peek](./first-app-guide.md)** — Full end-to-end app with `AppManifest.json`, UI SDK, linter, and WASM testing.
- **[Decorators Guide](./decorators-guide.md)** — Deep dive into `@handler`, `@on`, `"pulsar:decorators"`, and custom decorator libraries.
- **[Standard Library & API Docs](./standard-library.md)** — Complete catalog of all 100 built-in/host functions, decorator exports, and Go/TS embedding APIs.
- **[Tooling & Ecosystem Guide](./tooling-and-ecosystem.md)** — Compiler, formatter, linter, LSP, VS Code extension, and CI workflows.
- **[Language Reference Manual](./language-reference.md)** — Exact grammar, semantics, edge cases, and Bytecode v4 spec.
