# PulsarScript Standard Library (80 Core Built-ins + `pulsar:decorators`)

Generated directly from `vm/hostapi.json` and `stdlib/decorators.ts` for PulsarScript v1.3.0.

## Types & Coercion

| Signature | Returns | Behavior |
| --- | --- | --- |
| `typeOf(value)` | `string` | Type name: nil, number, string, boolean, array or object. |
| `string(value)` | `string` | Printed form of a value (§3.2). |
| `number(value)` | `number|nil` | Numbers as-is; true/false to 1/0; a decimal-literal string to its number; anything else to nil. |
| `concat(...parts)` | `string` | Joins the printed forms of all arguments. |
| `len(value)` | `number` | Length of a string in Unicode code points, or of an array. |
| `parseInt(s, base)` | `number|nil` | Whole string as an integer in base 2-36 (optional sign, surrounding whitespace); nil if any character is not a digit of the base. |
| `parseFloat(s)` | `number|nil` | Whole string as a decimal number with optional exponent; nil otherwise. |
| `toNumberOr(value, fallback)` | `any` | number(value), or fallback when that is nil. |

## Math

| Signature | Returns | Behavior |
| --- | --- | --- |
| `abs(n)` | `number` | Absolute value. |
| `floor(n)` | `number` | Largest integer not greater than n. |
| `ceil(n)` | `number` | Smallest integer not less than n. |
| `round(n)` | `number` | Nearest integer; halves round up (toward +Infinity), as in JavaScript. |
| `sqrt(n)` | `number` | Square root; NaN for negative n. |
| `pow(base, exponent)` | `number` | base raised to exponent. |
| `min(a, b)` | `number` | Smaller of a and b. |
| `max(a, b)` | `number` | Larger of a and b. |
| `clamp(n, lo, hi)` | `number` | min(max(n, lo), hi). |
| `isInteger(value)` | `boolean` | True for a number with no fractional part. |
| `isFinite(value)` | `boolean` | True for a number that is not NaN or ±Infinity. |
| `sin(n)` | `number` | Sine of n in radians. |
| `cos(n)` | `number` | Cosine of n in radians. |
| `tan(n)` | `number` | Tangent of n in radians. |
| `atan2(y, x)` | `number` | Two-argument arctangent of y/x in radians. |
| `log(n)` | `number` | Natural logarithm of n. |
| `log10(n)` | `number` | Base-10 logarithm of n. |
| `exp(n)` | `number` | Euler's number e raised to the power n. |
| `mathPi()` | `number` | The ratio of a circle's circumference to its diameter (pi). |
| `mathE()` | `number` | Euler's number (e). |

## Strings

| Signature | Returns | Behavior |
| --- | --- | --- |
| `toUpper(s)` | `string` | Upper case (Unicode simple case mapping). |
| `toLower(s)` | `string` | Lower case (Unicode simple case mapping). |
| `trim(s)` | `string` | Removes leading and trailing whitespace. |
| `indexOf(s, sub, start?)` | `number` | Code-point index of the first occurrence of sub at or after start (default 0), or -1. |
| `lastIndexOf(s, sub, start?)` | `number` | Code-point index of the last occurrence of sub at or before start (default end), or -1. |
| `split(s, sep)` | `array` | Splits s by sep (or into code points when sep is empty). |
| `replace(s, target, replacement)` | `string` | Replaces all non-overlapping occurrences of target with replacement. |
| `startsWith(s, prefix)` | `boolean` | Whether s begins with prefix. |
| `endsWith(s, suffix)` | `boolean` | Whether s ends with suffix. |
| `repeat(s, count)` | `string` | Concatenates count copies of s (count truncated toward zero; non-negative). |
| `padStart(s, length, fill?)` | `string` | Pads the start of s with fill (default space) up to length code points. |
| `padEnd(s, length, fill?)` | `string` | Pads the end of s with fill (default space) up to length code points. |
| `charCodeAt(s, index)` | `number|nil` | Unicode code point at code-point index, or nil if out of range. |
| `fromCharCode(code)` | `string` | Single-character string for Unicode scalar value code. |
| `substr(s, start, length)` | `string` | Up to length code points from start (both truncated toward zero; negative values are errors). |

## JSON & Time

| Signature | Returns | Behavior |
| --- | --- | --- |
| `clock()` | `number` | Milliseconds since the Unix epoch. |
| `dateFormat(ms, pattern?)` | `string` | Formats epoch milliseconds in UTC (default YYYY-MM-DDTHH:mm:ss.SSSZ). |
| `dateParse(s)` | `number|nil` | Parses an ISO-8601 UTC/offset date string into epoch milliseconds, or nil. |
| `jsonParse(s)` | `any` | Parses JSON text into PulsarScript values (null maps to nil; max depth 64). |
| `jsonStringify(value)` | `string` | Formats a value as JSON with sorted keys (max depth 64; rejects non-finite numbers and functions). |

## Random

| Signature | Returns | Behavior |
| --- | --- | --- |
| `random()` | `number` | Pseudo-random number in [0, 1). |
| `randomInt(a, b)` | `number` | Pseudo-random integer in [min(a, b), max(a, b)], bounds truncated toward zero. |
| `randomSeed(seed)` | `nil` | Seeds random and randomInt so a run is repeatable on the same runtime. |

## Arrays

| Signature | Returns | Behavior |
| --- | --- | --- |
| `arrayLen(a)` | `number` | Number of elements. |
| `arrayPush(a, ...values)` | `array` | New array with values appended. |
| `arrayPop(a)` | `any` | Last element, or nil when empty. Does not change a. |
| `arraySlice(a, start, end)` | `array` | Elements from start up to end (exclusive); indices truncated and clamped; start > end gives []. |
| `arrayConcat(a, ...rest)` | `array` | New array joining all arguments. |
| `arrayIndexOf(a, value)` | `number` | Index of the first element == value, or -1. |
| `arrayJoin(a, sep?)` | `string` | Joins printed elements using sep (default ","). |
| `arrayIncludes(a, value)` | `boolean` | Whether any element == value. |
| `arrayMap(a, fn)` | `array` | New array containing fn(el) for each element. |
| `arrayFilter(a, fn)` | `array` | New array of elements for which fn(el) is truthy. |
| `arrayReduce(a, fn, initial)` | `any` | Reduces elements left-to-right starting at initial via fn(acc, el). |
| `arrayFind(a, fn)` | `any` | First element for which fn(el) is truthy, or nil. |
| `arraySort(a, cmp?)` | `array` | New stably sorted array (numeric/code-point order by default, or cmp(a, b) returning negative/zero/positive). |

## Objects

| Signature | Returns | Behavior |
| --- | --- | --- |
| `objKeys(o)` | `array` | Keys in sorted order. |
| `objValues(o)` | `array` | Values in sorted key order. |
| `objHas(o, key)` | `boolean` | Whether string(key) is a key of o. |
| `objGet(o, key)` | `any` | Value at string(key), or nil. |
| `objSet(o, key, value)` | `object` | New object with string(key) set to value. |
| `objDelete(o, key)` | `object` | New object without string(key). |
| `objEntries(o)` | `array` | Array of [key, value] pairs in sorted key order. |
| `objMerge(a, ...rest)` | `object` | New object merging keys left-to-right; later values overwrite earlier ones. |

## Events & Runtime

| Signature | Returns | Behavior |
| --- | --- | --- |
| `registerHandler(name, handler)` | `nil` | Exposes a top-level function by name or function/closure value to the host under name. |
| `on(event, handler)` | `nil` | Registers a function listener for named host/script events. |
| `emit(name, payload?)` | `nil` | Emits an event {name, payload} to the host or event queue. |
| `sleep(ms)` | `nil` | Suspends execution for at least ms milliseconds. |
| `yield()` | `nil` | Yields control back to the host scheduler. |
| `callApply(fn, args)` | `any` | Calls fn with elements of args as positional arguments. |
| `applyDecorator(decorator, target, ctx)` | `function` | Invokes decorator(target) or decorator(target, ctx); returns target if result is nil. |
| `assert(condition, message?)` | `any` | Returns condition if truthy, or raises a catchable runtime error. |

## Standard Module: `"pulsar:decorators"`

| Export | Kind | Description |
| --- | --- | --- |
| `isDecoratorContext(v: any): boolean` | `function` | Returns true when v is a PulsarScript decorator context object. |
| `createDecorator(builder: (...args) => (fn, ctx) => fn): function` | `function` | Wraps a builder function so the resulting decorator works both bare (`@dec`) and with arguments (`@dec(...args)`). |
| `compose(...decorators: function[]): (fn, ctx) => function` | `function` | Composes multiple decorators right-to-left (bottom-to-top) into a single decorator. |
| `@handler / @handler(name?: string)` | `const` | Registers the decorated function as a host RPC/service handler via `registerHandler`. |
| `onEvent(eventName: string): (fn, ctx) => function` | `function` | Registers the decorated function as a listener for `eventName` via `on`. |
| `@deprecated / @deprecated(message?: string)` | `const` | Marks a function as deprecated (pass-through at runtime). |
| `@memoize / @memoize(maxSize?: number)` | `const` | Caches return values keyed by serialized arguments, with optional FIFO `maxSize` eviction. |
| `@once` | `const` | Evaluates the decorated function at most once and caches its first successful return value. |
| `@retry / @retry(attempts?: number, delayMs?: number)` | `const` | Retries failed calls up to `attempts` (default 3) with optional `delayMs` sleep between retries. |
| `@log / @log(label?: string)` | `const` | Prints arguments before calling and the return value after calling the decorated function. |
| `@timed / @timed(label?: string)` | `const` | Prints the execution duration in milliseconds using `clock()`. |
| `validate(predicate: function, message?: string): (fn, ctx) => function` | `function` | Asserts `predicate(...args)` is truthy before invoking the decorated function. |
| `catchDefault(fallback?: any): (fn, ctx) => function` | `function` | Catches runtime errors thrown by the decorated function and returns `fallback` (default `nil`). |
