#import "template.typ": pulsar-doc, callout, doc-table, accent

#show: pulsar-doc.with(
  title: "Standard Library & API Documentation",
  subtitle: "All 80 core built-ins, 20 host APIs, pulsar:decorators exports, and Go/TS embedding APIs.",
  category: "API Reference",
  outline-depth: 2,
)

This document catalogs every callable built-in, host API, #raw("\"pulsar:decorators\"") export, and embedding API in #strong[PulsarScript v1.3] (#raw("vm/hostapi.json") v2).

#v(4pt)

= 1. Overview & Validation Layers

Every built-in and host function is registered in #text(fill: accent)[#raw("vm/hostapi.json")] and enforced in three layers:

#enum.item(1)[#strong[Compile time (#raw("SemanticAnalyzer")):] Unknown function names and wrong argument counts fail compilation immediately. Deprecated entries emit compile warnings.]
#enum.item(2)[#strong[Load time (#raw("vm.VerifyModule")):] Rejects bytecode containing unknown #raw("HOST_CALL") names or invalid argument counts before any instruction executes.]
#enum.item(3)[#strong[Call time (#raw("Interpreter") / Go VM):] Checks runtime parameter types. Wrong types raise a catchable runtime error.]

#strong[General conventions:]

- #strong[String indices and lengths] (#raw("len"), #raw("indexOf"), #raw("lastIndexOf"), #raw("substr"), #raw("padStart"), #raw("padEnd"), #raw("charCodeAt")) count #strong[Unicode code points], not UTF-8 bytes or UTF-16 code units.
- #strong[Value semantics:] Collection functions always return new arrays/objects without mutating inputs.
- #strong[Core vs. Host:] All 80 #raw("core") functions run inside every VM with no host privileges. All 20 #raw("host") functions delegate to the embedding host and require their declared capability scope.

#v(4pt)

= 2. Core Standard Library (80 Functions)

== 2.1 Types & Coercion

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

== 2.2 Math & Trigonometry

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

== 2.3 Strings & Unicode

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

== 2.4 Arrays & Higher-Order Functions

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

== 2.5 Objects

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

== 2.6 JSON & Date/Time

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

== 2.7 Deterministic Random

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

== 2.8 Runtime, Events & Decorators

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

= 3. Host Capability APIs (20 Functions)

Host calls are supplied by the embedding host (#raw("pulsaros-api"), #raw("host.ts"), or #raw("vmrun -sandbox-root")). Calling one without a host provider or without its declared capability scope in #raw("AppManifest.json") raises a catchable runtime error (#raw("permission denied") or #raw("host call not available")).

== 3.1 Key-Value Store (#raw("kv"))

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

== 3.2 Filesystem Read (#raw("fs.read")) & Write (#raw("fs.write"))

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

== 3.3 Events, Windows & IPC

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

= 4. Virtual Module #raw("\"pulsar:decorators\"") (13 Exports)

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

= 5. Embedding APIs

== 5.1 Go VM (#raw("github.com/PulsarDynamics/pulsarscript/vm"))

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

== 5.2 TypeScript Interpreter (#raw("host.ts"))

#raw("import { createInterpreter, runSource } from \"./host\";\n\nconst res = runSource(`print(\"hi\");`, {\n  ipc: { send(env) { return null; } },\n  io: { readFile, writeFile, listDir },\n  events: { emit(payload) {}, poll() { return null; } },\n  limits: { maxSteps: 250_000, timeoutMs: 1500, maxCallDepth: 256 },\n});", lang: "ts", block: true)

- #raw("createInterpreter(options?: InterpreterOptions): Interpreter") — Constructs a reusable interpreter instance with host bridges.
- #raw("runSource(source: string, options?: InterpreterOptions): RunResult") — Lexes, links, analyzes, and runs code, returning #raw("{ success, interpreter?, error? }") without throwing on script errors.
