# PulsarScript Verified Examples

Compiled showcase programs and CI-verified conformance examples from `tests/conformance/`.

## Showcase Programs

### Closures & Upvalues

First-class functions capture enclosing locals as Lua-style shared upvalues compiled to OP_CLOSURE, OP_GET_UPVALUE, OP_SET_UPVALUE, and OP_CLOSE_UPVALUE.

```puls
function makeCounter(start, step) {
  var value = start;
  return function() {
    var current = value;
    value += step;
    return current;
  };
}

var nextId = makeCounter(100, 10);
var ids = arrayMap([0, 0, 0], function(_) {
  return nextId();
});

print("ids: " + jsonStringify(ids));
print("type: " + typeOf(nextId) + " -> " + string(nextId));
```

Output:

```text
ids: [100,110,120]
type: function -> <fn anonymous>
```

### Function Decorators & Custom Libraries

Built-in @handler/@on/@deprecated, the "pulsar:decorators" stdlib, and pure PulsarScript decorator libraries using ...args and callApply.

```puls
import { memoize, createDecorator, compose } from "pulsar:decorators";

const withTag = createDecorator(function(...opts) {
  var tag = len(opts) >= 1 && opts[0] != nil ? opts[0] : "app";
  return function(fn, ctx) {
    return function(...args) {
      return `[${tag}:${ctx.name}] ` + string(callApply(fn, args));
    };
  };
});

function doubleResult(fn) {
  return function(...args) {
    return callApply(fn, args) * 2;
  };
}

@memoize(16)
function fib(n) {
  return n <= 2 ? 1 : fib(n - 1) + fib(n - 2);
}

@handler("calc.score")
@compose(withTag("rpc"), doubleResult)
function sumAll(...nums) {
  return arrayReduce(nums, function(acc, x) { return acc + x; }, 0);
}

print("fib(10): " + string(fib(10)));
print(sumAll(2, 3, 5));
```

Output:

```text
fib(10): 55
[rpc:sumAll] 20
handlers: calc.score
```

### Copy-on-Write Value Semantics (D15)

Every assignment copies by value semantics, while Copy-on-Write structural sharing makes 20,000 array appends and 10,000 object key writes run in milliseconds.

```puls
var base = { tags: ["rpc", "sandbox"], count: 1 };
var snapshot = base; // Independent snapshot under D15

// Nested index assignment compiles cleanly in v1.2
base.tags[len(base.tags)] = "cow";
base.count = 42;
base.removed = true;
base = objDelete(base, "removed");

print("snapshot: " + jsonStringify(snapshot));
print("updated:  " + jsonStringify(base));
```

Output:

```text
snapshot: {"count":1,"tags":["rpc","sandbox"]}
updated:  {"count":42,"tags":["rpc","sandbox","cow"]}
```

### Escapes, Templates & String Ordering

Full Unicode escapes (\u{...}), nested template literals, and lexicographic code-point ordering (<, <=, >, >=) work out of the box.

```puls
var files = ["zeta.puls", "alpha.puls", "beta.puls"];
var ordered = arraySort(files);

var lines = arrayMap(ordered, function(name) {
  var badge = name < "gamma" ? "core" : "tail";
  return `• ${padEnd(name, 11)} [${badge}]`;
});

print(arrayJoin(lines, "\n"));
print("alpha < beta? " + string("alpha" < "beta"));
```

Output:

```text
• alpha.puls  [core]
• beta.puls   [core]
• zeta.puls   [tail]
alpha < beta? true
```

### JSON, Dates & Pragmatic Syntax

Block comments /* ... */, ternary ?:, hex 0x..., scientific 1e3, canonical sorted-key JSON, and UTC date helpers share strict Go VM parity.

```puls
/* Parse, annotate, and format deterministically */
var hexPort = 0x1055;
var budgetMs = 1.5e3;
var payload = jsonParse("{\"z\":true,\"a\":42}");

var mode = budgetMs <= 1500 ? "rpc" : "service";
var ts = dateParse("2026-11-23T20:00:00Z");
var out = objMerge(payload, {
  mode: mode,
  port: hexPort,
  day: dateFormat(ts, "YYYY-MM-DD")
});

print(jsonStringify(out));
```

Output:

```text
{"a":42,"day":"2026-11-23","mode":"rpc","port":4181,"z":true}
```

### Capability-Gated Host Calls (fs + kv + events)

Every host call is typed in hostapi.json and checked at runtime against granted manifest capabilities. Try toggling fs.read or kv off above!

```puls
// Read sandboxed files & state via capability gates
var files = fsList("/docs");
var names = arrayMap(files, function(e) { return e.name; });
var sorted = arraySort(names);

kvSet("lastDir", "/docs");
emitEvent({ action: "listed", count: len(sorted) });

print("docs: " + jsonStringify(sorted));
print("kv.theme: " + string(kvGet("theme")));
```

Output:

```text
docs: ["assets","notes.md","spec.md","todo.txt"]
kv.theme: pulsar-dark
emitted: {"action":"listed","count":4}
```

### Uncatchable Step & Memory Budgets

Runaway loops and allocation bombs hit MemoryLimitError or BudgetError cleanly—and try/catch can never intercept or outlive a budget violation.

```puls
// Even try/catch cannot escape a hard budget cap
try {
  var blob = "pulsar-";
  for (var i = 0; i < 40; i += 1) {
    blob = blob + blob;
  }
  print("unexpected length: " + string(len(blob)));
} catch (err) {
  print("caught in script: " + err.message);
}
```

Output:

```text
[uncatchable Error] memory limit exceeded: string length 458752 exceeds limit of 262144 bytes
```

### Linked Modules & File Manager RPC

import/export modules link at build time into a single portable Bytecode v4 bundle with unified source maps across files (examples/file-manager-reference.puls).

```puls
// Reference File Manager Pro script (LANG-13):
// - RPC handlers with cursor pagination for UI operations ("listSorted", "planRename", "applyRenamePage")
// - Service watcher using on("fs.change", ...) and emit("watcher.summary", ...)

import { sortEntries, planBatchRename, summarizeChanges } from "./file-manager-utils.puls";

var watcherQueue = [];

registerHandler("listSorted", function(path, by, asc) {
  var raw = fsList(path);
  return sortEntries(raw, by, asc);
});

registerHandler("planRename", function(dirPath, findStr, replaceStr, prefix) {
  var raw = fsList(dirPath);
  var all = planBatchRename(dirPath, raw, findStr, replaceStr, prefix);
  return arrayFilter(all, function(item) { return item.changed; });
});

registerHandler("applyRenamePage", function(plan, cursor, pageSize) {
  var total = len(plan);
  var start = cursor < 0 ? 0 : cursor;
  var end = start + pageSize;
  if (end > total) end = total;
  var slice = arraySlice(plan, start, end);
  var moved = 0;
  for (var item of slice) {
    if (fsRename(item.from, item.to)) {
      moved = moved + 1;
    }
  }
  return {
    moved: moved,
    nextCursor: end,
    done: end >= total
  };
});

on("fs.change", function(ev) {
  watcherQueue[len(watcherQueue)] = ev;
  if (ev.flush || len(watcherQueue) >= 4) {
    var summary = summarizeChanges(watcherQueue);
    watcherQueue = [];
    emit("watcher.summary", summary);
  }
});
```

Output:

```text
handlers: listSorted, planRename, applyRenamePage
listSorted(3 entries) -> [{isDir: true, name: "assets", size: 0}, {isDir: false, name: "notes.md", size: 1420}, {isDir: false, name: "spec.md", size: 512}, {isDir: false, name: "todo.txt", size: 256}]
applyRenamePage(cursor=0, size=2) -> {done: false, moved: 2, nextCursor: 2}
```

## Verified Conformance Examples

### Arithmetic (`tests/conformance/basics/arithmetic.puls`)

```puls
print(1 + 2);
print(10 - 4);
print(6 * 7);
print(9 / 3);
```

Expected output:

```text
3
6
42
3
```

### Comments (`tests/conformance/basics/comments.puls`)

```puls
// a line comment
print(1); // trailing
// print(2);
```

Expected output:

```text
1
```

### Comparison (`tests/conformance/basics/comparison.puls`)

```puls
print(1 < 2);
print(2 <= 2);
print(3 > 4);
print(4 >= 5);
```

Expected output:

```text
true
true
false
false
```

### Anonymous Basic (`tests/conformance/closures/anonymous_basic.puls`)

```puls
var add = function(a, b) { return a + b; };
print(add(3, 4));
```

Expected output:

```text
7
```

### Capture Read Write (`tests/conformance/closures/capture_read_write.puls`)

```puls
function make() {
  var n = 10;
  function inc(d) {
    n = n + d;
    return n;
  }
  return [inc, function() { return n; }];
}
var pair = make();
print(pair[1]());
print(pair[0](5));
print(pair[1]());
```

Expected output:

```text
10
15
15
```

### Captured Collection Value Semantics (`tests/conformance/closures/captured_collection_value_semantics.puls`)

```puls
function test() {
  var orig = {items: [1, 2]};
  var snap = orig;
  var mutate = function() { orig.items[0] = 99; };
  mutate();
  return [orig.items[0], snap.items[0]];
}
print(test());
```

Expected output:

```text
[99, 1]
```

### Assert Basic (`tests/conformance/decorators/assert_basic.puls`)

```puls
print(assert(42));
print(assert("ok", "should pass"));
print(assert(0, "zero is truthy"));

try {
  assert(false);
} catch (e) {
  print(e.kind);
}

try {
  assert(nil, "custom fail");
} catch (e) {
  print(e.kind);
}
```

Expected output:

```text
42
ok
0
runtime
runtime
```

### Builtin Deprecated Noop (`tests/conformance/decorators/builtin_deprecated_noop.puls`)

```puls
@deprecated
function oldOne(x) {
  return x + 1;
}

@deprecated("use newTwo instead")
function oldTwo(x) {
  return x * 2;
}

print(oldOne(4));
print(oldTwo(4));
```

Expected output:

```text
5
8
```

### Builtin Handler And On (`tests/conformance/decorators/builtin_handler_and_on.puls`)

```puls
@handler
function echo(x) {
  return x;
}

@handler("customEcho")
function echoTwo(a, b) {
  return a + ":" + b;
}

@on("fs.change")
function onChange(evt) {
  return evt;
}

print(echo("hi"));
print(echoTwo("a", "b"));
print(onChange("ok"));
```

Expected output:

```text
hi
a:b
ok
```

### Bare Return (`tests/conformance/functions/bare_return.puls`)

```puls
function f() { return; }
print(f());
```

Expected output:

```text
nil
```

### Call And Return (`tests/conformance/functions/call_and_return.puls`)

```puls
function add(a, b) { return a + b; }
print(add(2, 3));
```

Expected output:

```text
5
```

### Call Before Declaration (`tests/conformance/functions/call_before_declaration.puls`)

```puls
print(later(2));
function later(x) { return x * 10; }
```

Expected output:

```text
20
```

### Cow Array Aliasing (`tests/conformance/arrays/cow_array_aliasing.puls`)

```puls
// Value semantics with CoW backing: aliases remain isolated across appends, overwrites, and ping-pong.
function testCoW() {
  var a = [1, 2, 3];
  var b = a;
  b[0] = 99;
  b[len(b)] = 4;
  var c = a;
  c[len(c)] = 10;
  print(a);
  print(b);
  print(c);

  // Ping-pong reads and writes between two branches.
  var x = [0];
  var y = x;
  for (var i = 1; i <= 5; i += 1) {
    x[0] = i;
    y[0] = -i;
  }
  print(x[0]);
  print(y[0]);

  // Self-containment.
  var orig = [1, 2];
  var s = orig;
  s[0] = s;
  print(s);
  print(orig);
}
testCoW();
```

Expected output:

```text
[1, 2, 3]
[99, 2, 3, 4]
[1, 2, 3, 10]
5
-5
[[1, 2], 2]
[1, 2]
```

### Cow Array Build 2000 (`tests/conformance/arrays/cow_array_build_2000.puls`)

```puls
// Building a 2,000-element array via a[len(a)] = i inside a function (CoW + no SET_LOCAL stack leak).
function build(n) {
  var a = [];
  for (var i = 0; i < n; i += 1) {
    a[len(a)] = i;
  }
  return a;
}
var res = build(2000);
print(len(res));
print(res[0]);
print(res[1999]);
```

Expected output:

```text
2000
0
1999
```

### Empty (`tests/conformance/arrays/empty.puls`)

```puls
var a = [];
print(arrayLen(a));
```

Expected output:

```text
0
```

### Cow Object Aliasing And Scale (`tests/conformance/objects/cow_object_aliasing_and_scale.puls`)

```puls
// Object value semantics with CoW backing and 1,500-key construction.
var o = {a: 1, b: 2};
var snap = o;
o.c = 3;
o.a = 99;
print(snap);
print(o);

function buildObj(n) {
  var m = {};
  for (var i = 0; i < n; i += 1) {
    m["k" + i] = i;
  }
  return m;
}
var big = buildObj(1500);
print(len(objKeys(big)));
print(objGet(big, "k0"));
print(objGet(big, "k1499"));
```

Expected output:

```text
{a: 1, b: 2}
{a: 99, b: 2, c: 3}
1500
0
1499
```

### Has Keys (`tests/conformance/objects/has_keys.puls`)

```puls
var o = {a: 1, b: 2};
print(objHas(o, "a"));
print(objHas(o, "z"));
print(arrayLen(objKeys(o)));
```

Expected output:

```text
true
false
2
```

### Literal Get (`tests/conformance/objects/literal_get.puls`)

```puls
var o = {name: "pulsar", version: 6};
print(objGet(o, "name"));
print(objGet(o, "version"));
```

Expected output:

```text
pulsar
6
```

### Escapes Basic (`tests/conformance/strings/escapes_basic.puls`)

```puls
var s = "a\nb\tc\\d\"e";
print(s);
print(len("a\rb") == 3);
print(substr("a\rb", 1, 1) == "\r");
```

Expected output:

```text
a
b	c\d"e
true
true
```

### Escapes Empty And Quotes (`tests/conformance/strings/escapes_empty_and_quotes.puls`)

```puls
print(len(""));
print(len("\""));
print("\"");
print("\\");
```

Expected output:

```text
0
1
"
\
```

### Escapes In Object Keys (`tests/conformance/strings/escapes_in_object_keys.puls`)

```puls
var o = {"a\nb": 1, "\u{41}": 2, "\"q\"": 3};
print(o["a\nb"]);
print(o.A);
print(o["\"q\""]);
print(objKeys(o));
```

Expected output:

```text
1
2
3
["\"q\"", "A", "a\nb"]
```

### Array Filter Basic (`tests/conformance/stdlib/array_filter_basic.puls`)

```puls
var src = [1, 2, 3, 4, 5, 6];
var evens = arrayFilter(src, function(x) { return x % 2 == 0; });
print(evens);
print(arrayFilter([], function(x) { return true; }));
```

Expected output:

```text
[2, 4, 6]
[]
```

### Array Find Basic (`tests/conformance/stdlib/array_find_basic.puls`)

```puls
var xs = [{id: 1, v: "a"}, {id: 2, v: "b"}, {id: 3, v: "c"}];
print(arrayFind(xs, function(x) { return x.id == 2; }));
print(arrayFind(xs, function(x) { return x.id == 99; }));
```

Expected output:

```text
{id: 2, v: "b"}
nil
```

### Array Hof Callback Error Caught (`tests/conformance/stdlib/array_hof_callback_error_caught.puls`)

```puls
function blowUp(x) {
  if (x == 2) return 1 / 0;
  return x * 10;
}
function run() {
  return arrayMap([1, 2, 3], blowUp);
}
try {
  run();
} catch (e) {
  print(e.kind);
  print(len(e.stack) >= 2);
  var s = arrayJoin(e.stack, "|");
  print(indexOf(s, "blowUp") >= 0);
  print(indexOf(s, "run") >= 0);
}
var safe = arrayMap([1, 0, 2], function(x) {
  try { return 10 / x; } catch (e) { return -1; }
});
print(safe);
```

Expected output:

```text
runtime
true
true
true
[10, -1, 5]
```

### Empty Backticks (`tests/conformance/templates/empty_backticks.puls`)

```puls
print(len(``));
print(`[${""}]`);
```

Expected output:

```text
0
[]
```

### Interpolation Basic (`tests/conformance/templates/interpolation_basic.puls`)

```puls
var a = 1 + 2;
var who = "Ada";
print(`sum=${a}, who=${who}`);
```

Expected output:

```text
sum=3, who=Ada
```

### Interpolation Closure Call (`tests/conformance/templates/interpolation_closure_call.puls`)

```puls
print(`fn=${(function(x) { return x + 1; })(9)}`);
```

Expected output:

```text
fn=10
```

### Else If Chain (`tests/conformance/control/else_if_chain.puls`)

```puls
var n = 5;
if (n < 0) { print("neg"); } else if (n == 0) { print("zero"); } else if (n < 10) { print("small"); } else { print("big"); }
```

Expected output:

```text
small
```

### For Loop (`tests/conformance/control/for_loop.puls`)

```puls
for (var i = 0; i < 3; i = i + 1) {
  print(i);
}
```

Expected output:

```text
0
1
2
```

### For Loop Scope (`tests/conformance/control/for_loop_scope.puls`)

```puls
var i = 100;
for (var i = 0; i < 2; i = i + 1) { }
print(i);
```

Expected output:

```text
100
```

### Break From Nested Blocks (`tests/conformance/loops/break_from_nested_blocks.puls`)

```puls
// break and continue leave blocks that declare locals.
var out = "";
for (var i = 0; i < 5; i += 1) {
  var tag = "i" + i;
  if (i == 1) { var skip = true; continue; }
  if (i == 3) { var stop = true; break; }
  out += tag;
}
print(out);
var after = "ok";
print(after);
```

Expected output:

```text
i0i2
ok
```

### Break Inner Only (`tests/conformance/loops/break_inner_only.puls`)

```puls
// break in a nested loop leaves only that loop.
var pairs = 0;
for (var i = 0; i < 3; i += 1) {
  for (var j = 0; j < 3; j += 1) {
    if (j == 1) { break; }
    pairs += 1;
  }
}
print(pairs);
```

Expected output:

```text
3
```

### Break Out Of Try (`tests/conformance/loops/break_out_of_try.puls`)

```puls
// break inside try leaves the try block without a stale handler.
var n = 0;
while (true) {
  n += 1;
  try { if (n == 2) { break; } } catch (e) { print("unexpected"); }
}
try { print(1 % 0); } catch (e) { print("handled " + n); }
```

Expected output:

```text
handled 2
```

### Emit Without Payload (`tests/conformance/events/emit_without_payload.puls`)

```puls
print(emit("ping"));
```

Expected output:

```text
nil
```

### On And Emit Basic (`tests/conformance/events/on_and_emit_basic.puls`)

```puls
var n = 0;
on("tick", function(p) {
  n = n + 1;
});
print(emit("ready", {ok: true}));
print(n);
```

Expected output:

```text
nil
0
```

### Sleep Negative Error (`tests/conformance/events/sleep_negative_error.puls`)

```puls
try {
  sleep(-5);
} catch (e) {
  print(e.kind);
}
try {
  sleep(sqrt(-1));
} catch (e) {
  print(e.kind);
}
```

Expected output:

```text
runtime
runtime
```

### Compound Assignment (`tests/conformance/operators/compound_assignment.puls`)

```puls
// x op= e is x = x op e for + - * / %.
var x = 10;
x += 5; x -= 3; x *= 2; x /= 4; x %= 4;
print(x);
var s = "a";
s += "b";
print(s);
```

Expected output:

```text
2
ab
```

### Compound On Element (`tests/conformance/operators/compound_on_element.puls`)

```puls
// Compound assignment works on elements and properties.
var a = [1, 2];
a[1] *= 10;
var o = {n: 1};
o.n += 1;
print(a);
print(o.n);
```

Expected output:

```text
[1, 20]
2
```

### Modulo (`tests/conformance/operators/modulo.puls`)

```puls
// % is the remainder, with the sign of the dividend.
print(7 % 3);
print(-7 % 3);
print(7.5 % 2);
```

Expected output:

```text
1
-1
1.5
```
