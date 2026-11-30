# Decorators in PulsarScript

PulsarScript supports Python/TypeScript-style **function decorators** (`@decorator`) starting in **PulsarScript v1.3** (Bytecode v4).

Decorators let you annotate, register, or wrap `function` declarations cleanly—using built-in host decorators (`@handler`, `@on`, `@deprecated`), the standard library module `"pulsar:decorators"`, or your own reusable `.puls` decorator libraries.

---

## 1. Syntax & Evaluation Order

Place one or more `@expression` decorators immediately above a `function` declaration (top-level or nested):

```puls
function logCalls(fn, ctx) {
  return function(...args) {
    print("calling " + ctx.name);
    return callApply(fn, args);
  };
}

@logCalls
function add(a, b) {
  return a + b;
}

print(add(2, 3));
```

### Key Rules

- **Expressions allowed:** Any callee works after `@`—an identifier (`@memoize`), call expression (`@retry(3)`), member access, or property call (`@decs.withTag("rpc")`).
- **Evaluation vs. application order:** Decorator expressions are evaluated **top-to-bottom**, then applied **bottom-to-top** (nearest the `function` first):
  - `@outer` on top of `@inner` acts like `outer(inner(fn))`.
- **Exported functions:** Put decorators *before* `export`:

```text
@handler("greet")
export function greet(name) {
  return "Hello, " + name;
}
```

- **Return value contract:** A decorator returns either a replacement `function` or `nil` (leaving `fn` unchanged for side-effect/metadata decorators like `@handler`). Returning any other non-`nil` value raises a runtime error.
- **Rest parameters & `callApply`:** Wrappers commonly accept `...args` and forward them via `callApply(fn, args)`:
  - Rest parameters must be the **last** parameter in the parameter list (`function(head, ...tail)`).
  - Inside a variadic function, the rest parameter is bound to a PulsarScript `array`.

---

## 2. Built-in Core Decorators (No Import Needed)

Three decorators are built into PulsarScript globally and work without an `import`:

| Decorator | Forms | Behavior |
|---|---|---|
| `@handler` | `@handler` or `@handler("name")` | Registers the function as a host RPC handler via `registerHandler`. Defaults to the function's own name when omitted. |
| `@on` | `@on("eventName")` | Subscribes the function to a host/app event via `on(eventName, fn)`. Requires 1 string argument. |
| `@deprecated` | `@deprecated` or `@deprecated("reason")` | Marks a function as deprecated without changing runtime behavior. |

```puls
@handler
function status() {
  return "ok";
}

@handler("health.ping")
function ping(msg) {
  return "pong: " + msg;
}

@on("tick")
function onTick(payload) {
  print("tick: " + string(payload));
}

@deprecated("Use status() instead")
function oldStatus() {
  return "legacy";
}

print(status());
print(ping("ready"));
```

> Built-in `@handler`, `@on`, and `@deprecated` do not require shadowing protection, though if you declare a local variable with the same name (`var handler = ...`), lexical resolution uses your local binding as expected.

---

## 3. Standard Library: `"pulsar:decorators"`

Import production-ready decorators and authoring helpers from the virtual `"pulsar:decorators"` module—available natively in the CLI linker, Go VM, and browser Script Studio without external files:

```puls
import { memoize, once, retry, validate, catchDefault, compose } from "pulsar:decorators";

function isPositive(n) {
  return typeOf(n) == "number" && n > 0;
}

@validate(isPositive, "n must be positive")
@memoize(32)
function fib(n) {
  if (n <= 2) {
    return 1;
  }
  return fib(n - 1) + fib(n - 2);
}

var attempts = 0;

@retry(3)
function flakyRead() {
  attempts += 1;
  if (attempts < 3) {
    assert(false, "temporary error");
  }
  return "loaded on attempt " + string(attempts);
}

@catchDefault("fallback")
function mightFail(flag) {
  assert(flag, "boom");
  return "ok";
}

print("fib(10) = " + string(fib(10)));
print(flakyRead());
print(mightFail(false));
```

`"pulsar:decorators"` exports:

- **Lifecycle & Host Registration:** `handler`, `onEvent`, `deprecated`
- **Caching & Control:** `memoize`, `once`, `retry`, `catchDefault`
- **Diagnostics & Guards:** `log`, `timed`, `validate`
- **Authoring Helpers:** `createDecorator`, `compose`, `isDecoratorContext`

---

## 4. Writing Custom Decorators

Because PulsarScript decorators are ordinary functions, you can write your own with zero boilerplate.

### 1-Argument Decorator `(fn)`

When a decorator function accepts **1 parameter**, PulsarScript passes only `fn`:

```puls
function doubleResult(fn) {
  return function(...args) {
    return callApply(fn, args) * 2;
  };
}

@doubleResult
function baseScore(a, b) {
  return a + b;
}

print(baseScore(3, 4));
```

### 2-Argument Context-Aware Decorator `(fn, ctx)`

When a decorator accepts **2 parameters** (or uses rest parameters like `...args` via `createDecorator`), PulsarScript passes `(fn, ctx)` where `ctx` describes the decorated declaration:

| Context Field | Type | Description |
|---|---|---|
| `ctx.name` | `string` | Original declared function name (preserved even after module linking). |
| `ctx.kind` | `string` | Always `"function"`. |
| `ctx.arity` | `number` | Number of fixed (non-rest) parameters. |
| `ctx.params` | `array` | Array of fixed parameter names (`["a", "b"]`). |
| `ctx.restParam` | `string \| nil` | Name of the `...rest` parameter, or `nil` if not variadic. |
| `ctx.variadic` | `boolean` | `true` when the function declares a `...rest` parameter. |
| `ctx.__pulsarDecoratorContext` | `boolean` | Always `true`; checked by `isDecoratorContext(v)`. |

### Dual Bare & Configured Decorators (`createDecorator`)

Use `createDecorator(builder)` from `"pulsar:decorators"` so callers can write either `@withTag` (using defaults) or `@withTag("rpc")` (with custom options):

```puls
import { createDecorator } from "pulsar:decorators";

const withTag = createDecorator(function(...opts) {
  var tag = len(opts) >= 1 && opts[0] != nil ? opts[0] : "app";
  return function(fn, ctx) {
    return function(...args) {
      var result = callApply(fn, args);
      return `[${tag}:${ctx.name}] ${string(result)}`;
    };
  };
});

function inspectArity(fn, ctx) {
  if (ctx.variadic) {
    return function(...args) {
      return callApply(fn, args);
    };
  }
  return nil; // Returning nil keeps the original function untouched
}

@withTag("AUTH")
function whoami(user) {
  return user;
}

@withTag
@inspectArity
function joinTags(prefix, ...tags) {
  return prefix + ":" + arrayJoin(tags, ",");
}

print(whoami("alice"));
print(joinTags("roles", "admin", "dev"));
```

---

## 5. Developing & Sharing Decorator Libraries (`.puls` Modules)

To build a reusable decorator library for your app or team, export your decorators from a `.puls` module and import them wherever needed. Multi-file relative imports are linked statically at compile time via `bun run compile`:

```puls
// scripts/my-decorators.puls
import { createDecorator, compose } from "pulsar:decorators";

export const withAudit = createDecorator(function(...opts) {
  var area = len(opts) >= 1 && opts[0] != nil ? opts[0] : "core";
  return function(fn, ctx) {
    return function(...args) {
      print(`[audit:${area}] ${ctx.name}`);
      return callApply(fn, args);
    };
  };
});

export function requireNonEmpty(fn, ctx) {
  assert(ctx.arity >= 1, ctx.name + " requires at least 1 parameter");
  return function(...args) {
    assert(len(args) >= 1 && string(args[0]) != "", ctx.name + ": first argument cannot be empty");
    return callApply(fn, args);
  };
}

export const guardedRpc = compose(withAudit("rpc"), requireNonEmpty);
```

Import and stack your library decorators alongside `@handler` in your app entrypoint:

```puls
// scripts/main.puls
import { guardedRpc } from "./my-decorators.puls";

@handler("greet")
@guardedRpc
export function greetUser(name) {
  return "Hello, " + name + "!";
}
```

Compile the linked module bundle to Bytecode v4 and run or inspect it:

```bash
bun run compile -- -g -s scripts/main.puls scripts/main.json
cd vm && go run ./cmd/vmrun -inspect ../scripts/main.json
```

---

## 6. Rules & Pitfalls

- **Declarations only:** Decorators apply only to named `function` declarations (`@dec function f() {}`), not anonymous function expressions (`var f = @dec function() {}` is invalid syntax).
- **Declaration-time execution:** Decorators run once when control flow executes the function declaration, inside the same VM step, call-depth, and memory cage as all other code.
- **No `applyDecorator` bypass:** When writing a custom decorator wrapper that invokes nested decorators manually, use `applyDecorator(dec, fn, ctx)` from core built-ins or `compose(...decs)` from `"pulsar:decorators"` so 1-arg `(fn)` and 2-arg `(fn, ctx)` decorators are both dispatched safely.
