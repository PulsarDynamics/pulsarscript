# PulsarScript Standard Library & API Documentation

This document catalogs every callable built-in, host API, `"pulsar:decorators"` export, and embedding API in **PulsarScript v1.3** (`vm/hostapi.json` v2).

---

## 1. Overview & Validation Layers

Every built-in and host function is registered in [`vm/hostapi.json`](../vm/hostapi.json) and enforced in three layers:

1. **Compile time (`SemanticAnalyzer`):** Unknown function names and wrong argument counts fail compilation immediately. Deprecated entries emit compile warnings.
2. **Load time (`vm.VerifyModule`):** Rejects bytecode containing unknown `HOST_CALL` names or invalid argument counts before any instruction executes.
3. **Call time (`Interpreter` / Go VM):** Checks runtime parameter types. Wrong types raise a catchable runtime error.

**General conventions:**
- **String indices and lengths** (`len`, `indexOf`, `lastIndexOf`, `substr`, `padStart`, `padEnd`, `charCodeAt`) count **Unicode code points**, not UTF-8 bytes or UTF-16 code units.
- **Value semantics:** Collection functions always return new arrays/objects without mutating inputs.
- **Core vs. Host:** All 80 `core` functions run inside every VM with no host privileges. All 20 `host` functions delegate to the embedding host and require their declared capability scope.

---

## 2. Core Standard Library (80 Functions)

### 2.1 Types & Coercion

| Function | Parameters | Returns | Behavior & Errors |
| --- | --- | --- | --- |
| `typeOf(value)` | `value: any` | `string` | Returns `"nil"`, `"number"`, `"string"`, `"boolean"`, `"array"`, `"object"`, or `"function"`. |
| `string(value)` | `value: any` | `string` | Canonical printed representation (§4.3 of Language Reference). |
| `number(value)` | `value: any` | `number \| nil` | Numbers unchanged; `true`→`1`, `false`→`0`; decimal/exponent strings parsed strictly; anything else returns `nil`. |
| `concat(...parts)` | `parts: any` (variadic) | `string` | Joins `string(part)` for all arguments (`concat()` returns `""`). |
| `len(value)` | `value: string \| array` | `number` | Unicode code-point count for strings, element count for arrays. Throws on other types. |
| `parseInt(s, base)` | `s: string \| number`, `base: number` | `number \| nil` | Parses entire string as integer in `base` 2–36 (optional sign & whitespace); returns `nil` if invalid. Throws if `base` is out of range. |
| `parseFloat(s)` | `s: string \| number` | `number \| nil` | Parses entire string as decimal number with optional exponent; returns `nil` otherwise. |
| `toNumberOr(value, fallback)` | `value: any`, `fallback: any` | `any` | Returns `number(value)`, or `fallback` when `number(value)` is `nil`. |

### 2.2 Math & Trigonometry

All numeric arguments must be `number`; passing a non-number raises a catchable runtime error.

| Function | Parameters | Returns | Behavior & Edge Cases |
| --- | --- | --- | --- |
| `abs(n)` | `n: number` | `number` | Absolute value. |
| `floor(n)` | `n: number` | `number` | Largest integer `<= n`. |
| `ceil(n)` | `n: number` | `number` | Smallest integer `>= n`. |
| `round(n)` | `n: number` | `number` | Nearest integer; halves round toward `+Infinity` (`round(-2.5) == -2`). |
| `sqrt(n)` | `n: number` | `number` | Square root; returns `NaN` for negative `n`. |
| `pow(base, exponent)` | `base: number`, `exponent: number` | `number` | `base` raised to `exponent`. |
| `min(a, b)` | `a: number`, `b: number` | `number` | Smaller of `a` and `b`. |
| `max(a, b)` | `a: number`, `b: number` | `number` | Larger of `a` and `b`. |
| `clamp(n, lo, hi)` | `n: number`, `lo: number`, `hi: number` | `number` | `min(max(n, lo), hi)`. |
| `isInteger(value)` | `value: any` | `boolean` | `true` for finite numbers with no fractional part; `false` otherwise. |
| `isFinite(value)` | `value: any` | `boolean` | `true` for numbers other than `NaN` and `±Infinity`; `false` otherwise. |
| `sin(n)` | `n: number` | `number` | Sine of `n` (radians). |
| `cos(n)` | `n: number` | `number` | Cosine of `n` (radians). |
| `tan(n)` | `n: number` | `number` | Tangent of `n` (radians). |
| `atan2(y, x)` | `y: number`, `x: number` | `number` | Two-argument arctangent of `y / x` (radians). |
| `log(n)` | `n: number` | `number` | Natural logarithm (`NaN` for `< 0`, `-Infinity` for `0`). |
| `log10(n)` | `n: number` | `number` | Base-10 logarithm. |
| `exp(n)` | `n: number` | `number` | `e^n`. |
| `mathPi()` | — | `number` | π (`3.141592653589793`). |
| `mathE()` | — | `number` | Euler's number `e` (`2.718281828459045`). |

### 2.3 Strings & Unicode

| Function | Parameters | Returns | Behavior & Errors |
| --- | --- | --- | --- |
| `toUpper(s)` | `s: string` | `string` | Unicode simple uppercase mapping (multi-char expansions like `ß` may vary between runtimes). |
| `toLower(s)` | `s: string` | `string` | Unicode simple lowercase mapping. |
| `trim(s)` | `s: string` | `string` | Removes leading and trailing whitespace. |
| `indexOf(s, sub, start?)` | `s: string`, `sub: string`, `start?: number` | `number` | Code-point index of first `sub` at or after `start` (default `0`), or `-1`. |
| `lastIndexOf(s, sub, start?)` | `s: string`, `sub: string`, `start?: number` | `number` | Code-point index of last `sub` at or before `start` (default end), or `-1`. |
| `split(s, sep)` | `s: string`, `sep: string` | `array` | Splits `s` by `sep` (into individual code points when `sep == ""`). |
| `replace(s, target, replacement)` | `s: string`, `target: string`, `replacement: string` | `string` | Replaces all non-overlapping occurrences of `target` with `replacement`. |
| `startsWith(s, prefix)` | `s: string`, `prefix: string` | `boolean` | Whether `s` begins with `prefix`. |
| `endsWith(s, suffix)` | `s: string`, `suffix: string` | `boolean` | Whether `s` ends with `suffix`. |
| `repeat(s, count)` | `s: string`, `count: number` | `string` | Repeats `s` `trunc(count)` times. Raises runtime error on negative `count` or memory limit breach. |
| `padStart(s, length, fill?)` | `s: string`, `length: number`, `fill?: string` | `string` | Pads start with `fill` (default `" "`) up to `length` code points. |
| `padEnd(s, length, fill?)` | `s: string`, `length: number`, `fill?: string` | `string` | Pads end with `fill` (default `" "`) up to `length` code points. |
| `charCodeAt(s, index)` | `s: string`, `index: number` | `number \| nil` | Unicode code point at code-point `index`, or `nil` if out of range. |
| `fromCharCode(code)` | `code: number` | `string` | Single-character string for Unicode scalar value `code`. Throws on invalid/surrogate code points. |
| `substr(s, start, length)` | `s: string`, `start: number`, `length: number` | `string` | Up to `length` code points from `start` (both truncated toward zero). **Negative `start` or `length` raises a runtime error.** |

### 2.4 Arrays & Higher-Order Functions

Callbacks passed to `arrayMap`, `arrayFilter`, `arrayReduce`, `arrayFind`, and `arraySort` share the caller's step/time/memory budgets. **Yielding, sleeping, or async host suspension inside a callback raises a runtime error.**

| Function | Parameters | Returns | Behavior & Errors |
| --- | --- | --- | --- |
| `arrayLen(a)` | `a: array` | `number` | Number of elements. |
| `arrayPush(a, ...values)` | `a: array`, `values: any` (min 1) | `array` | New array with `values` appended. |
| `arrayPop(a)` | `a: array` | `any` | Last element, or `nil` if empty. Does **not** modify `a`. |
| `arraySlice(a, start, end)` | `a: array`, `start: number`, `end: number` | `array` | Elements `[start, end)` truncated and clamped; returns `[]` when `start > end`. |
| `arrayConcat(a, ...rest)` | `a: array`, `rest: array` (min 1) | `array` | New array joining all input arrays. Throws if any argument is not an array. |
| `arrayIndexOf(a, value)` | `a: array`, `value: any` | `number` | First index where `el == value` (structural equality), or `-1`. |
| `arrayJoin(a, sep?)` | `a: array`, `sep?: string` | `string` | Joins `string(el)` with `sep` (default `","`). |
| `arrayIncludes(a, value)` | `a: array`, `value: any` | `boolean` | Whether any element equals `value`. |
| `arrayMap(a, fn)` | `a: array`, `fn: function` | `array` | New array of `fn(el)` for each element. |
| `arrayFilter(a, fn)` | `a: array`, `fn: function` | `array` | New array of elements where `fn(el)` is truthy. |
| `arrayReduce(a, fn, initial)` | `a: array`, `fn: function`, `initial: any` | `any` | Left-to-right fold starting from `initial` via `fn(acc, el)`. |
| `arrayFind(a, fn)` | `a: array`, `fn: function` | `any` | First element where `fn(el)` is truthy, or `nil`. |
| `arraySort(a, cmp?)` | `a: array`, `cmp?: function` | `array` | New stably sorted array (numeric/code-point order by default, or `cmp(a, b)` returning `<0`, `0`, `>0`). |

### 2.5 Objects

Keys are coerced with `string(key)` when passed to `obj*` helpers.

| Function | Parameters | Returns | Behavior |
| --- | --- | --- | --- |
| `objKeys(o)` | `o: object` | `array` | Keys in sorted code-unit order. |
| `objValues(o)` | `o: object` | `array` | Values in sorted key order. |
| `objHas(o, key)` | `o: object`, `key: any` | `boolean` | Whether `string(key)` exists in `o`. |
| `objGet(o, key)` | `o: object`, `key: any` | `any` | Value at `string(key)`, or `nil`. |
| `objSet(o, key, value)` | `o: object`, `key: any`, `value: any` | `object` | New object with `string(key)` set to `value`. |
| `objDelete(o, key)` | `o: object`, `key: any` | `object` | New object without `string(key)`. |
| `objEntries(o)` | `o: object` | `array` | Array of `[key, value]` pairs in sorted key order. |
| `objMerge(a, ...rest)` | `a: object`, `rest: object` (min 1) | `object` | New object merging keys left-to-right; later values overwrite earlier ones. |

### 2.6 JSON & Date/Time

| Function | Parameters | Returns | Behavior & Errors |
| --- | --- | --- | --- |
| `jsonParse(s)` | `s: string` | `any` | Parses JSON into PulsarScript values (`null` → `nil`). Raises runtime error on invalid JSON or nesting depth `> 64`. |
| `jsonStringify(value)` | `value: any` | `string` | Formats JSON with sorted keys. Raises runtime error on nesting depth `> 64`, `NaN`/`±Infinity`, or `function` values. |
| `clock()` | — | `number` | Current Unix epoch time in milliseconds. |
| `dateFormat(ms, pattern?)` | `ms: number`, `pattern?: string` | `string` | Formats UTC epoch ms (default `"YYYY-MM-DDTHH:mm:ss.SSSZ"`). |
| `dateParse(s)` | `s: string` | `number \| nil` | Parses ISO-8601 UTC/offset string into epoch ms, or `nil` if invalid. |

### 2.7 Deterministic Random

| Function | Parameters | Returns | Behavior |
| --- | --- | --- | --- |
| `random()` | — | `number` | Pseudo-random number in `[0, 1)`. |
| `randomInt(a, b)` | `a: number`, `b: number` | `number` | Inclusive integer in `[min(a, b), max(a, b)]` (bounds truncated toward zero). |
| `randomSeed(seed)` | `seed: number` | `nil` | Seeds the VM's PRNG for repeatable runs on the same runtime (Go and TS use different algorithms). |

### 2.8 Runtime, Events & Decorators

| Function | Parameters | Returns | Behavior & Errors |
| --- | --- | --- | --- |
| `registerHandler(name, handler)` | `name: string`, `handler: string \| function` | `nil` | Exposes a handler function (or top-level function name) to the host under `name`. |
| `on(event, handler)` | `event: string`, `handler: function` | `nil` | Registers a listener invoked on `DispatchEvent(event, payload)`. |
| `emit(name, payload?)` | `name: string`, `payload?: any` | `nil` | Emits `{name, payload}` to the host callback or VM event queue. |
| `sleep(ms)` | `ms: number` | `nil` | Suspends execution for at least `ms` ms (uncatchable `ErrYielded`). Negative or non-finite `ms` raises a runtime error. |
| `yield()` | — | `nil` | Yields control back to the host scheduler (uncatchable `ErrYielded`). |
| `callApply(fn, args)` | `fn: function`, `args: array` | `any` | Calls `fn` with elements of `args` as positional arguments (max 255). |
| `applyDecorator(decorator, target, ctx)` | `decorator: function`, `target: function`, `ctx: object` | `function` | Calls `decorator(target)` or `decorator(target, ctx)`; returns `target` when result is `nil`. |
| `assert(condition, message?)` | `condition: any`, `message?: string` | `any` | Returns `condition` if truthy; otherwise raises a catchable runtime error. |

---

## 3. Host Capability APIs (20 Functions)

Host calls are supplied by the embedding host (`pulsaros-api`, `host.ts`, or `vmrun -sandbox-root`). Calling one without a host provider or without its declared capability scope in `AppManifest.json` raises a catchable runtime error (`permission denied` or `host call not available`).

### 3.1 Key-Value Store (`kv`)

| Function | Parameters | Returns | Behavior |
| --- | --- | --- | --- |
| `kvGet(key)` | `key: string` | `any` | Value stored under `key` for `(user, app)`, or `nil`. |
| `kvSet(key, value)` | `key: string`, `value: any` | `any` | Persists JSON-serializable `value` under `key`. |
| `kvDelete(key)` | `key: string` | `any` | Deletes `key`. |

### 3.2 Filesystem Read (`fs.read`) & Write (`fs.write`)

Paths are scoped to `AppData/<appId>` by default, to the user's full tree with `fs.user`, or to an explicit desktop handle via `grant:<handle>`. Path escapes (`..`) fail with a runtime error.

| Function | Parameters | Returns | Capability | Behavior |
| --- | --- | --- | --- | --- |
| `fsRead(path)` | `path: string` | `string \| nil` | `fs.read` | Reads UTF-8 text file, or `nil` if missing. |
| `fsList(path)` | `path: string` | `array` | `fs.read` | Directory entries `{name, dir, size, modified}`. |
| `fsStat(path)` | `path: string` | `object \| nil` | `fs.read` | Entry metadata `{name, dir, size, modified}`, or `nil` if missing. |
| `fsExists(path)` | `path: string` | `boolean` | `fs.read` | Whether `path` exists. |
| `fsQuota()` | — | `object` | `fs.read` | `{used, max}` storage quota in bytes. |
| `fsReadBase64(path)` | `path: string` | `string \| nil` | `fs.read` | Reads binary file as Base64, or `nil` if missing. |
| `fsWrite(path, content)` | `path: string`, `content: any` | `boolean` | `fs.write` | Writes `string(content)`, creating missing parent folders. |
| `fsWriteBase64(path, data)` | `path: string`, `data: string` | `boolean` | `fs.write` | Decodes Base64 and writes binary bytes. |
| `fsDelete(path)` | `path: string` | `boolean` | `fs.write` | Deletes file or folder recursively. |
| `fsMkdir(path)` | `path: string` | `boolean` | `fs.write` | Creates folder and missing parents. |
| `fsRename(from, to)` | `from: string`, `to: string` | `boolean` | `fs.write` | Renames or moves within root/grant boundary. |
| `fsCopy(from, to)` | `from: string`, `to: string` | `boolean` | `fs.write` | Recursively copies within root/grant boundary. |

### 3.3 Events, Windows & IPC

| Function | Parameters | Returns | Capability | Behavior |
| --- | --- | --- | --- | --- |
| `emitEvent(payload?)` | `payload?: any` | `any` | `events` | Emits an event to the host or internal VM queue. |
| `pollEvent()` | — | `any` | `events` | Dequeues next event, or `nil`. |
| `notifyWindow(payload)` | `payload: any` | `nil` | `window` | Sends `payload` to open app windows as an SDK `script.event`. |
| `ipcSetContext(deviceId, processId)` | `deviceId: string`, `processId: string` | `nil` | `ipc` | Sets target context for `ipcSend` (cannot impersonate another device/process on server). |
| `ipcSend(channel, op, payload)` | `channel: string`, `op: string`, `payload: any` | `any` | `ipc` | Sends a PulsarOS IPC message; enforced against manifest channel/op scopes and rate limits. |

---

## 4. Virtual Module `"pulsar:decorators"` (13 Exports)

Imported via `import { ... } from "pulsar:decorators";` (source: [`stdlib/decorators.ts`](../stdlib/decorators.ts)).

| Export | Kind | Signature | Behavior & Assertions |
| --- | --- | --- | --- |
| `isDecoratorContext` | `function` | `isDecoratorContext(v: any): boolean` | `true` when `v` is an object with `__pulsarDecoratorContext == true`. |
| `createDecorator` | `function` | `createDecorator(builder): function` | Wraps `builder` so the decorator works both bare (`@dec`) and called (`@dec(...args)`). Asserts `builder` and returned decorator are functions. |
| `compose` | `function` | `compose(...decorators): (fn, ctx) => function` | Composes decorators right-to-left (bottom-to-top). Asserts every arg is a function. |
| `handler` | `const` | `@handler` / `@handler(name?: string)` | Registers function via `registerHandler(name ?? ctx.name, fn)`. Asserts `<= 1` arg and string name if provided. |
| `onEvent` | `function` | `onEvent(eventName: string): (fn, ctx) => function` | Registers function via `on(eventName, fn)`. Asserts string `eventName`. |
| `deprecated` | `const` | `@deprecated` / `@deprecated(message?: string)` | Pass-through at runtime; triggers compile/lint warnings at call sites. |
| `memoize` | `const` | `@memoize` / `@memoize(maxSize?: number)` | Caches return values keyed by `jsonStringify(callArgs)` (falls back to `string(callArgs)`), with optional FIFO eviction when `maxSize > 0`. Asserts integer `>= 0`. |
| `once` | `const` | `@once` | Calls the wrapped function once and returns the cached result on subsequent calls. Asserts 0 args. |
| `retry` | `const` | `@retry` / `@retry(attempts = 3, delayMs = 0)` | Retries thrown runtime errors up to `attempts` (`>= 1` integer), optionally sleeping `delayMs` (`>= 0` finite) between attempts. |
| `log` | `const` | `@log` / `@log(label?: string)` | Prints `[label] call(...)` before and `[label] -> result` after invocation. |
| `timed` | `const` | `@timed` / `@timed(label?: string)` | Measures execution with `clock()` and prints `[label] <N>ms`. |
| `validate` | `function` | `validate(predicate, message = "validation failed")` | Asserts `predicate(...callArgs)` is truthy before invoking the wrapped function. |
| `catchDefault` | `function` | `catchDefault(fallback = nil)` | Catches runtime errors and returns `fallback`. |

---

## 5. Embedding APIs

### 5.1 Go VM (`github.com/PulsarDynamics/pulsarscript/vm`)

**Module Loading & Construction:**
- `LoadModule(data []byte) (Module, error)` — Parses JSON bytecode (v0–v4), validates header, and runs `VerifyModule`.
- `VerifyModule(mod Module) error` — Validates opcodes, jump/function/upvalue bounds, and `HOST_CALL` registry contracts.
- `HostAPIJSON() string` — Returns the embedded `vm/hostapi.json` specification.
- `NewVM(mod Module, host HostCallbacks) *VM` / `NewVMWithConfig(mod Module, host HostCallbacks, cfg VMConfig) *VM`
- Preset configs: `DefaultVMConfig()`, `RPCVMConfig()`, `ServiceVMConfig()`.

**Execution & Async Suspension:**
- `vm.Run() error` / `vm.RunWithBudget(maxSteps int, maxDuration time.Duration) error`
- `vm.DispatchHandler(name string, args []Value) (Value, error)` / `DispatchHandlerWithBudget(...)`
- `vm.DispatchEvent(name string, payload Value) error` / `DispatchEventWithBudget(...)`
- `vm.Tick(maxSteps int, maxDuration time.Duration) TickResult` / `vm.TickLoop(...)`
- `vm.Suspended() bool`, `vm.PendingHostCall() *PendingHostCall`, `vm.ResumeAsync(result Value, callErr error) error`, `vm.ContinueWithBudget(...)`
- `vm.TopOfStack() (Value, bool)` — Reads stack top value (e.g., after debugger halt).

**Disassembly & `.puls.decomp`:**
- `DisassembleStructured(mod Module) Disassembly` — Returns constants, sorted functions with `EndAddress` and `RetIPs`, annotated instructions, and listing.
- `FormatDecomp(meta DecompMeta, d Disassembly) string` — Emits `.puls.decomp` text format.

**Runtime Function Hooks:**
- `vm.AddHook(h FunctionHook) error` (`HookBefore`, `HookAfter`, `HookReplace`; supports declarative `ReturnValue` or compiled `HookModule`; optional `ReturnIP` for `after` hooks).
- `vm.RemoveHook(id string) bool`, `vm.ClearHooks()`, `vm.Hooks() []FunctionHook`.

**Interactive Debugger (`*Debugger`):**
- `NewDebugger(vm *VM) *Debugger`
- Breakpoints: `AddBreakpoint(file, line)`, `AddIPBreakpoint(ip)`, `AddFunctionBreakpoint(name, onReturn)`, plus `Remove*`, `ClearBreakpoints`, `Breakpoints`, `IPBreakpoints`, `FunctionBreakpoints`.
- Execution: `Continue()`, `StepIn()`, `StepOver()`, `StepOut()`, `StepInstruction()`, `Snapshot(reason)`, `ResetBudgets()`.
- Live mutations: `SetLocal(frameIdx, name, val)`, `SetGlobal(name, val)`, `SetReturnValue(val)` (valid when paused on `OpReturn`).

### 5.2 TypeScript Interpreter (`host.ts`)

```ts
import { createInterpreter, runSource } from "./host";

const res = runSource(`print("hi");`, {
  ipc: { send(env) { return null; } },
  io: { readFile, writeFile, listDir },
  events: { emit(payload) {}, poll() { return null; } },
  limits: { maxSteps: 250_000, timeoutMs: 1500, maxCallDepth: 256 },
});
```

- `createInterpreter(options?: InterpreterOptions): Interpreter` — Constructs a reusable interpreter instance with host bridges.
- `runSource(source: string, options?: InterpreterOptions): RunResult` — Lexes, links, analyzes, and runs code, returning `{ success, interpreter?, error? }` without throwing on script errors.
