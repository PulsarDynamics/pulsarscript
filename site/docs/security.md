# PulsarScript Security & Threat Model

PulsarScript is designed as **untrusted-code execution infrastructure** for PulsarOS applications. Scripts compile to verified Bytecode v4 and run inside a capability-restricted Go virtual machine (`github.com/PulsarDynamics/pulsarscript/vm`) with hard, uncatchable resource limits.

This document specifies what scripts cannot access by default, how capabilities and budgets are enforced across language, VM, and host boundaries, and what responsibilities remain with the embedding host.

---

## 1. Three-Layer Security Architecture

PulsarScript separates security controls into three distinct enforcement layers:

| Layer | Where Enforced | What It Guarantees |
| --- | --- | --- |
| **Language & Compiler** | `Lexer.ts`, `Parser.ts`, `Linker.ts`, `SemanticAnalyzer.ts`, `tools/linter.ts` | No raw pointers, FFI, reflection, dynamic `eval`, or `loadModule`. Calls resolve statically against `vm/hostapi.json`. D15 value semantics prevent shared-reference aliasing across snapshots. `bun run lint` flags undeclared `AppManifest.json` capability scopes at build time. |
| **Go VM Runtime** | `vm/vm.go`, `vm/hostapi.go` (`VerifyModule`) | Rejects malformed or unauthorized bytecode before execution. Enforces stack/call depth caps, string/collection bounds, heap object/byte caps, step budgets, and wall-clock timeouts. Budget/memory errors are uncatchable by `try/catch`. |
| **Embedding Host** | `HostCallbacks.HostCall`, PulsarOS API, `contracts/app_manifest.schema.json` | Enforces capability checks against the verified `AppManifest.json` scopes, canonicalizes and sandboxes filesystem paths, isolates per-app KV storage, enforces IPC channel ACLs and rate limits, and bounds external payload sizes. |

---

## 2. Default-Deny Isolation

By default, a PulsarScript VM instance has **zero I/O, filesystem, network, KV, window, or IPC access**:

- Only the **80 pure core built-ins** (`typeOf`, math, strings, arrays, objects, JSON, UTC date helpers, PRNG, decorators, and handler/event registration) execute inside the VM without host intervention.
- All **20 host functions** (`fsRead`, `fsWrite`, `fsList`, `fsStat`, `fsExists`, `fsDelete`, `fsMkdir`, `fsRename`, `fsCopy`, `fsQuota`, `fsReadBase64`, `fsWriteBase64`, `kvGet`, `kvSet`, `kvDelete`, `emitEvent`, `pollEvent`, `notifyWindow`, `ipcSetContext`, `ipcSend`) trap out via `HOST_CALL` to the host's `HostCallbacks.HostCall` dispatcher.
- If a host callback is not provided (or denies the capability), the script receives a runtime error (or `nil` in bare `vmrun` without `-sandbox-root`). There is **no ambient authority**: scripts have no access to OS environment variables, raw sockets, OS processes, `fs` outside the host's sandbox root, or another app's memory.

---

## 3. Capability Declaration & Non-Escalation

Capabilities are declared statically in `AppManifest.json` (validated against `contracts/app_manifest.schema.json`):

```json
{
  "permissions": {
    "scopes": ["fs.read", "kv", "events"]
  }
}
```

Valid capability scopes in `contracts/app_manifest.schema.json` are:

| Scope | Granted Access | Host Functions Gated |
| --- | --- | --- |
| `fs.read` | Read-only sandboxed filesystem inspection | `fsRead`, `fsList`, `fsStat`, `fsExists`, `fsQuota`, `fsReadBase64` |
| `fs.write` | Mutating sandboxed filesystem operations | `fsWrite`, `fsDelete`, `fsMkdir`, `fsRename`, `fsCopy`, `fsWriteBase64` |
| `fs.user` | User-selected file access scope (manifest policy) | Host-mediated user file grants |
| `kv` | App-scoped key-value persistence | `kvGet`, `kvSet`, `kvDelete` |
| `events` | Host event queue emission and polling | `emitEvent`, `pollEvent` |
| `window` | Sending notifications to the app's UI windows | `notifyWindow` |
| `ipc` | PulsarOS IPC messaging on manifest-allowed channels | `ipcSetContext`, `ipcSend` |

**Can capabilities be escalated at runtime?** **No.**
- There is no runtime `requestPermission()` or dynamic scope-granting primitive inside PulsarScript.
- Capabilities are fixed when the host loads the app's `AppManifest.json`.
- At build time, `bun run lint` checks every `HOST_CALL` against `AppManifest.json` and emits a `missing-capability` error if a script calls a host function whose capability is missing from `permissions.scopes`.
- At runtime, if a script calls an ungranted host function (including via hand-crafted bytecode), the host returns `ERR_PERMISSION` (`ScriptError`).

---

## 4. Three-Layer Host Call Validation

Every call to a built-in or host function passes through three gates (SPEC §8):

1. **Compile time (`SemanticAnalyzer.ts`)**: Resolves every function call against user declarations and `vm/hostapi.json`. Unknown function names (`Unknown function 'x'.`) and wrong argument counts fail compilation so `try/catch` cannot hide typos.
2. **Load time (`vm.VerifyModule` in `vm/hostapi.go`)**: Inspects the entire bytecode stream before the VM executes instruction `0`:
   - Rejects unknown opcodes (`0..52` only) and truncated operands.
   - Verifies `FUNC` / `CLOSURE` targets exist in `mod.Functions`, upvalue indices are non-negative, and `selfSlot` is in bounds (`0 <= selfSlot < fn.Locals`).
   - Verifies `INDEX_GET` / `INDEX_SET` operands are `0` or `1`.
   - Verifies every `HOST_CALL` references a valid string constant in `mod.Constants`, names an entry present in `vm/hostapi.json`, and passes an argument count within `[minArgs, maxArgs]`.
3. **Call time (`HostFunction.checkCall`)**: Before executing a core built-in or invoking `HostCallbacks.HostCall`, the VM checks argument types (`number`, `string`, `boolean`, `array`, `object`, `function`, `any`, or unions like `string|number`) against `vm/hostapi.json`. Only validated `provider: "host"` calls reach `HostCall`.

---

## 5. Untrusted Bytecode Verification

Because PulsarOS hosts may load `.pulsar` bundles compiled externally, `vm.LoadModule` + `vm.VerifyModule` treats **all incoming bytecode JSON as untrusted input**:

- **Supported format versions**: `vm.LoadModule` loads Bytecode v0–v4 (`BytecodeVersion = 4`) and rejects any unknown or future format version (`> 4`).
- **Bundle staleness detection**: Bytecode v1–v4 headers embed `"sourceHash": "sha256:<hex>"` computed over the UTF-8 source text so `appbundle` and hosts can verify a bundle matches its `.puls` source.
- **Continuous fuzzing**: `vm/fuzz_test.go` (`FuzzLoadModuleAndRun`) continuously feeds arbitrary malformed JSON and bytecode streams into `LoadModule` + bounded `Run` under CI and nightly workflows to ensure untrusted bundles cannot panic the Go process or hang execution.

---

## 6. Execution & Memory Budgets (`vm/vm.go`)

Every VM instance runs under explicit resource caps. Hosts select a preset (`RPCVMConfig()`, `ServiceVMConfig()`, `DefaultVMConfig()`) or pass a custom `VMConfig`:

| Resource / Limit | `RPCVMConfig()` | `ServiceVMConfig()` | `DefaultVMConfig()` | Exceeded Behavior |
| --- | --- | --- | --- | --- |
| **Step Cap (`MaxSteps`)** | `250,000` | `10,000,000` | `10,000,000` | `ErrStepBudgetExceeded` — **uncatchable** |
| **Wall Time (`MaxDuration`)** | `1,500 ms` | `10 s` | `10 s` | `ErrTimeBudgetExceeded` — **uncatchable** |
| **Max String (`MaxStringBytes`)** | `1 MiB` | `4 MiB` | `16 MiB` | `MemoryLimitError` (`ErrMemoryLimit`) — **uncatchable** |
| **Max Collection (`MaxCollectionLen`)** | `100,000` | `100,000` | `1,000,000` | `MemoryLimitError` (`ErrMemoryLimit`) — **uncatchable** |
| **Max Heap Objects (`MaxHeapCount`)** | `250,000` | `500,000` | `1,000,000` | `MemoryLimitError` (`ErrMemoryLimit`) — **uncatchable** |
| **Estimated Live Memory (`MaxMemoryBytes`)** | `16 MiB` | `64 MiB` | `256 MiB` | `MemoryLimitError` (`ErrMemoryLimit`) — **uncatchable** |
| **Call Depth (`MaxCallDepth`)** | `256` | `256` | `256` | Runtime error — catchable by `try/catch` |
| **Stack Depth (`MaxStackDepth`)** | `1024` | `1024` | `1024` | Runtime error — catchable by `try/catch` |

**Why uncatchable budgets matter:**
In `vm/vm.go`, `isUncatchable(err)` returns `true` for `ErrStepBudgetExceeded`, `ErrTimeBudgetExceeded`, `ErrMemoryLimit`, `ErrYielded`, and `ErrSuspended`. Even if a hostile script wraps an infinite loop or string-doubling bomb inside `try { ... } catch (e) { ... }`, the VM immediately unwinds all call frames and aborts execution without entering the `catch` block:

```puls
// Demonstration: try/catch cannot intercept an uncatchable memory or step budget error.
function safeCompute(items) {
  try {
    return arrayMap(items, function(x) {
      return x * 2;
    });
  } catch (e) {
    // Only catchable runtime errors (e.g. type mismatch, division by zero) arrive here.
    return [];
  }
}

print(safeCompute([1, 2, 3]));
```

- **Callbacks share the caller's budget**: Functions passed to `arrayMap`, `arrayFilter`, `arrayReduce`, `arrayFind`, and `arraySort` charge their steps, wall time, and allocations against the active VM execution budget.
- **Async suspension**: `ErrSuspended` and `sleep`/`yield` unwind cleanly without triggering `catch`, and accumulated step/time/memory budgets carry across resumption (except debugger pause time, which is excluded while paused at a breakpoint).

---

## 7. Inter-Script Isolation & Communication

- **Isolated VM per app**: Each app runs in its own VM instance with private globals, stack, upvalues, and handler table. Scripts cannot read or mutate another app's globals, functions, or heap objects.
- **Handler isolation**: UI and API calls (`Pulsar.script.call`) can only invoke handlers explicitly registered via `registerHandler(name, fn)` or `@handler` within the app's own bundle. An app cannot call another app's handlers directly.
- **Controlled communication (`ipcSend`, events)**: Cross-service communication uses `ipcSend(channel, op, payload)`, which is gated by the `ipc` scope, restricted to channels and operations permitted by the app's manifest, and rate-limited by the host. `ipcSetContext` cannot switch a server script to another device or process identity.

---

## 8. Threat Model: Trust Boundaries & Host Responsibilities

### What PulsarScript Defends Against

- **Infinite loops & CPU starvation**: Bounded by `MaxSteps` and `MaxDuration`.
- **Allocation bombs & OOM**: Bounded by `MaxStringBytes`, `MaxCollectionLen`, `MaxHeapCount`, and `MaxMemoryBytes` (string concatenation, array/object growth, `repeat`, `jsonParse` depth cap of 64).
- **Try/catch budget evasion**: Prevented by `isUncatchable`.
- **Malformed or malicious bytecode**: Prevented by `VerifyModule` bounds/opcode/arity validation before execution.
- **Unregistered host calls**: Prevented at compile time (`SemanticAnalyzer`), load time (`VerifyModule`), and call time (`checkCall`).
- **Cross-app memory corruption**: Prevented by isolated VM instances and Go memory safety.

### What the Embedding Host Must Enforce

PulsarScript's VM provides the computation cage; the host provides the I/O boundary:

1. **Capability enforcement in `HostCallbacks.HostCall`**: The VM passes validated arguments to `HostCall`; the host must check the app's granted `AppManifest.json` scopes and return `vm.NewScriptError(vm.ErrPermission, ...)` when unauthorized.
2. **Path canonicalization & root confinement**: For `fs.*` calls, the host must resolve `..`, symlinks, and relative segments and confine paths to the app's sandbox directory (as `vmrun -sandbox-root` does).
3. **IPC ACLs & rate limiting**: The host must validate `channel` and `op` against app permissions and enforce quotas (`ErrRateLimit`, `ErrQuota`, `ErrQueueFull`).
4. **KV tenant isolation**: Prefix or partition KV keys by `appId` / user identity so one app cannot read another app's keys.
5. **Host-side memory & concurrency**: `MaxMemoryBytes` estimates VM-managed values (`Value`, arrays, objects, closures, strings). Large buffers allocated inside external host Go code during a `HostCall` should be bounded by the host (`fsQuota`, payload limits, host timeouts).
6. **Side channels**: PulsarScript does not attempt constant-time execution or Spectre/timing-channel mitigation; do not place unisolated secret keys directly inside untrusted script memory.
