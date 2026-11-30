# PulsarScript Error Reference

AI coding agents and developers interact with PulsarScript errors across **five stages**: lexing/parsing, module linking, static analysis/linting, bytecode loading/verification, and VM execution (catchable runtime errors vs. uncatchable resource limits).

---

## 1. Error Lifecycle Overview

| Stage | Source | Catchable by `try/catch`? | Typical Cause |
| --- | --- | --- | --- |
| **Lexical** | `Lexer.ts` (`ParseError`) | No (fails compile) | Unexpected character, unterminated string/template/`/*` comment, invalid `\escape` or `\u{...}` |
| **Syntax** | `Parser.ts` (`ParseError`) | No (fails compile) | Missing `;`, missing `)`, invalid expression, using JS-only syntax (`let`, `++`, `=>`, `switch`) |
| **Linking** | `Linker.ts` (`SemanticError`) | No (fails compile) | Missing imported `.puls` file, circular import, missing export, assigning to imported binding |
| **Semantic** | `SemanticAnalyzer.ts` (`SemanticError`) | No (fails compile) | Undeclared variable, duplicate declaration, assigning to `const`/function, unknown function, wrong built-in arity, `break`/`continue` outside loop, unreachable code |
| **Linter** | `tools/linter.ts` (`LintDiagnostic`) | No (CI/build gate) | Unused variables, shadowing, wrong user-function arity, missing `AppManifest.json` capability scope, `@deprecated` usage |
| **Bytecode Load / Verify** | `vm.LoadModule` / `vm.VerifyModule` | No (fails load) | Unsupported bytecode version (`> 4`), corrupt JSON, unknown opcode, invalid jump/function address, unknown `HOST_CALL` |
| **Runtime (Catchable)** | `Interpreter.ts` / `vm/vm.go` | **Yes** | Division/modulo by zero, type mismatch (`true + 1`), out-of-bounds index, missing/denied host capability (`ERR_PERMISSION`), `assert()` failure, call/stack depth overflow |
| **Runtime (Uncatchable)** | `vm/vm.go` (`isUncatchable`) | **No** | Step budget (`ErrStepBudgetExceeded`), wall-clock timeout (`ErrTimeBudgetExceeded`), memory/string/collection cap (`MemoryLimitError`), `ErrYielded`, `ErrSuspended` |

---

## 2. Caught Runtime Error Object (`try / catch`)

When a catchable runtime error occurs inside `try { ... } catch (e) { ... }`, `e` is an object with these exact keys (SPEC §7):

| Key | Type | Description |
| --- | --- | --- |
| `kind` | `string` | Always `"runtime"` |
| `line` | `number \| nil` | Source line of the failing operation, or `nil` if compiled without `-s` |
| `message` | `string` | Human-readable error message (wording can differ between TS interpreter and Go VM — **do not branch on `e.message`**) |
| `stack` | `array` | Innermost-first call frame strings, e.g. `["inner (util.puls:2)", "outer (app.puls:5)", "<script> (app.puls:9)"]` |

```puls
function divide(a, b) {
  return a / b;
}

try {
  print(divide(10, 0));
} catch (e) {
  print("kind=" + e.kind + " line=" + string(e.line) + " frames=" + string(len(e.stack)));
}
```

---

## 3. Host `ScriptError` Codes (`vm/errors.go`)

Embedding hosts return structured `*vm.ScriptError` values from `HostCallbacks.HostCall`. These map directly to catchable runtime errors with deterministic prefixes (`<CODE>: <message>`):

| Error Code | Constant (`vm/errors.go`) | Meaning | Typical Trigger & Fix |
| --- | --- | --- | --- |
| `ERR_PERMISSION` | `ErrPermission` | Access denied to resource | Script called a host function (e.g. `fsWrite`, `kvSet`, `ipcSend`) whose capability is not granted in `AppManifest.json` `permissions.scopes`. Add the required scope or remove the call. |
| `ERR_QUOTA` | `ErrQuota` | Resource quota exceeded | Storage or disk quota exhausted (check `fsQuota()` before large writes). |
| `ERR_NOT_FOUND` | `ErrNotFound` | Resource not found | Target file, directory, handler, or IPC endpoint does not exist. Check `fsExists(path)` first or handle `nil` return. |
| `ERR_TYPE` | `ErrType` | Type mismatch | Host received an unexpected value shape inside a structured payload. |
| `ERR_RATE_LIMIT` | `ErrRateLimit` | Rate limit exceeded | Too many `ipcSend` or host calls in a short window; back off or batch operations. |
| `ERR_QUEUE_FULL` | `ErrQueueFull` | Event queue at capacity | Too many queued host/script events (`defaultEventCap = 64` per VM queue); drain with `pollEvent()` or throttle emissions. |
| `ERR_IO` | `ErrIOError` | I/O operation failed | Underlying filesystem or transport failure (also default wrapper for generic Go errors via `AsScriptError`). |
| `ERR_TIMEOUT` | `ErrTimeout` | Operation timed out | External host I/O or IPC round-trip timed out before VM budget expired. |
| `ERR_INVALID` | `ErrInvalid` | Invalid argument or state | Invalid path (e.g. path traversal outside sandbox), malformed IPC channel/op, or invalid state. |

---

## 4. Linter Diagnostic Rules (`tools/linter.ts`)

Running `bun run lint <file.puls>` (and LSP diagnostics) reports structured `LintDiagnostic` entries `{ rule, severity, message, line, column }`:

| Rule | Severity | Trigger | How to Fix |
| --- | --- | --- | --- |
| `syntax-error` | `error` | Lexer or parser error | Fix syntax (missing `;`, unsupported JS token, unterminated string). |
| `no-unused-vars` | `warning` | Declared `var`, `const`, `function`, `param`, `import`, or `catch` binding is never read | Use the binding, export it, register it via `registerHandler` / `@handler` / `@on`, or prefix unused names with `_` (e.g. `_unused`). |
| `no-shadow` | `warning` | Inner declaration shadows a binding in an enclosing scope | Rename the inner binding or prefix deliberately ignored parameters with `_`. |
| `unreachable-code` | `warning` | Statements appear after `return`, `break`, or an exhaustive `if/else` return | Remove dead statements after terminating control flow. |
| `wrong-arity` | `error` | Built-in, host call, or undecorated user function called with wrong argument count | Match the signature in `vm/hostapi.json` or the function declaration. |
| `no-unknown-host-call` | `error` | Call to a function not declared in scope and not in `vm/hostapi.json` | Fix spelling, import the helper, or declare the function. |
| `missing-capability` | `error` | Host call requires a capability not listed in `AppManifest.json` `permissions.scopes` | Add the capability (`fs.read`, `fs.write`, `kv`, `events`, `window`, `ipc`) to `AppManifest.json` or remove the call. |
| `deprecated-function` | `warning` | Calling a user function marked with `@deprecated` | Migrate callers to the replacement API noted in `@deprecated("...")`. |
| `deprecated-host-call` | `warning` | Calling a `vm/hostapi.json` entry marked `"deprecated"` | Follow the deprecation note before removal in a future minor release. |

---

## 5. Uncatchable VM Sentinel Errors (`vm/vm.go`)

These errors terminate execution immediately and **bypass `try/catch`**:

| Sentinel / Type | Message Pattern | Cause & Mitigation |
| --- | --- | --- |
| `ErrStepBudgetExceeded` | `step budget exceeded` | Exceeded `VMConfig.MaxSteps` (250,000 in `RPCVMConfig`, 10M default). Paginate work across calls or reduce loop iterations. |
| `ErrTimeBudgetExceeded` | `time budget exceeded` | Exceeded `VMConfig.MaxDuration` (1,500 ms in `RPCVMConfig`, 10 s default). Avoid O(N^2) loops and batch large jobs. |
| `MemoryLimitError` (`ErrMemoryLimit`) | `[line N] memory limit exceeded: ...` | Exceeded `MaxStringBytes`, `MaxCollectionLen`, `MaxHeapCount`, or `MaxMemoryBytes`. Stream/paginate data and avoid building giant concatenated strings or arrays. |
| `ErrYielded` | `yielded` | Script called `yield()` or `sleep(ms)`; host scheduler resumes later. |
| `ErrSuspended` | `suspended` | Async host call paused the VM awaiting external completion. |

---

## 6. Common Errors & Fixes

### A. Parse Error: Unsupported JS Syntax or Single Quotes

Invalid:

```text
let count = 0;
count++;
var msg = 'hello';
```

Fixed:

```puls
var count = 0;
count += 1;
var msg = "hello";
print(`${msg}: ${count}`);
```

### B. Semantic Error: Unknown Function or Undeclared Variable

Invalid:

```text
// Error: Unknown function 'push'. / Variable is not defined.
var xs = [1, 2];
push(xs, 3);
total = 10;
```

Fixed:

```puls
var xs = [1, 2];
xs = arrayPush(xs, 3);
var total = 10;
print(xs);
print(total);
```

### C. Semantic Error: Element Assignment Used as Expression or Invalid Target

Invalid:

```text
// Compile error: Element/property assignment must be a statement and start with a variable.
var a = [1, 2];
var b = (a[0] = 9);
```

Fixed:

```puls
var a = [1, 2];
a[0] = 9;
var b = a;
print(b);
```

### D. Runtime Error: Mixed Comparison or Arithmetic on Non-Numbers

Invalid:

```text
// Runtime Error: < requires two numbers or two strings; + requires numbers unless a side is string.
print("1" < 2);
print(true + 1);
```

Fixed:

```puls
print(number("1") < 2);
print((true ? 1 : 0) + 1);
```

### E. Linter / Capability Error: Calling Host API Without Manifest Scope

Invalid (if `AppManifest.json` only has `"scopes": ["fs.read"]`):

```text
// Lint error [missing-capability]: 'kvSet' requires capability 'kv'
// Runtime error: ERR_PERMISSION
kvSet("theme", "dark");
```

Fixed (`AppManifest.json` includes `"scopes": ["fs.read", "kv"]` and script checks availability):

```puls
// Ensure "kv" is listed in AppManifest.json -> permissions.scopes
var theme = kvGet("theme");
if (theme == nil) {
  print("using default theme");
}
```
