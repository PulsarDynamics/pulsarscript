export const PULSAR_DECORATORS_SPECIFIER = "pulsar:decorators";

export const PULSAR_DECORATORS_SOURCE = `// Standard decorator library ("pulsar:decorators") written in PulsarScript.

export function isDecoratorContext(v) {
  return typeOf(v) == "object" && objGet(v, "__pulsarDecoratorContext") == true;
}

export function createDecorator(builder) {
  assert(typeOf(builder) == "function", "createDecorator: expected builder function");
  return function(...args) {
    if (len(args) == 2 && typeOf(args[0]) == "function" && isDecoratorContext(args[1])) {
      var dec = builder();
      assert(typeOf(dec) == "function", "createDecorator: builder must return a decorator function");
      return applyDecorator(dec, args[0], args[1]);
    }
    var dec = callApply(builder, args);
    assert(typeOf(dec) == "function", "createDecorator: builder must return a decorator function");
    return dec;
  };
}

export function compose(...decorators) {
  for (var i = 0; i < len(decorators); i += 1) {
    assert(typeOf(decorators[i]) == "function", "compose: all arguments must be functions");
  }
  return function(fn, ctx) {
    var current = fn;
    for (var i = len(decorators) - 1; i >= 0; i -= 1) {
      current = applyDecorator(decorators[i], current, ctx);
    }
    return current;
  };
}

export const handler = createDecorator(function(...args) {
  assert(len(args) <= 1, "handler: expected 0 or 1 argument (name)");
  var customName = len(args) == 1 ? args[0] : nil;
  if (customName != nil) {
    assert(typeOf(customName) == "string", "handler: name must be a string");
  }
  return function(fn, ctx) {
    var targetName = customName != nil ? customName : ctx.name;
    registerHandler(targetName, fn);
    return fn;
  };
});

export function onEvent(eventName) {
  assert(typeOf(eventName) == "string", "onEvent: eventName must be a string");
  return function(fn, _ctx) {
    on(eventName, fn);
    return fn;
  };
}

export const deprecated = createDecorator(function(...args) {
  assert(len(args) <= 1, "deprecated: expected 0 or 1 argument (message)");
  if (len(args) == 1 && args[0] != nil) {
    assert(typeOf(args[0]) == "string", "deprecated: message must be a string");
  }
  return function(fn, _ctx) {
    return fn;
  };
});

export const memoize = createDecorator(function(...args) {
  assert(len(args) <= 1, "memoize: expected 0 or 1 argument (maxSize)");
  var maxSize = 0;
  if (len(args) == 1 && args[0] != nil) {
    assert(typeOf(args[0]) == "number" && isInteger(args[0]) && args[0] >= 0, "memoize: maxSize must be a non-negative integer");
    maxSize = args[0];
  }
  return function(fn, _ctx) {
    var cache = {};
    var order = [];
    return function(...callArgs) {
      var key = "";
      try {
        key = jsonStringify(callArgs);
      } catch (_err) {
        key = string(callArgs);
      }
      if (objHas(cache, key)) {
        return objGet(cache, key);
      }
      var res = callApply(fn, callArgs);
      if (maxSize > 0) {
        if (len(order) >= maxSize) {
          cache = objDelete(cache, order[0]);
          order = arraySlice(order, 1, len(order));
        }
        order = arrayPush(order, key);
      }
      cache = objSet(cache, key, res);
      return res;
    };
  };
});

export const once = createDecorator(function(...args) {
  assert(len(args) == 0, "once: takes no arguments");
  return function(fn, _ctx) {
    var called = false;
    var cached = nil;
    return function(...callArgs) {
      if (!called) {
        cached = callApply(fn, callArgs);
        called = true;
      }
      return cached;
    };
  };
});

export const retry = createDecorator(function(...args) {
  assert(len(args) <= 2, "retry: expected 0 to 2 arguments (attempts, delayMs)");
  var attempts = len(args) >= 1 && args[0] != nil ? args[0] : 3;
  var delayMs = len(args) >= 2 && args[1] != nil ? args[1] : 0;
  assert(typeOf(attempts) == "number" && isInteger(attempts) && attempts >= 1, "retry: attempts must be an integer >= 1");
  assert(typeOf(delayMs) == "number" && isFinite(delayMs) && delayMs >= 0, "retry: delayMs must be a non-negative number");
  return function(fn, _ctx) {
    return function(...callArgs) {
      for (var attempt = 1; attempt < attempts; attempt += 1) {
        try {
          return callApply(fn, callArgs);
        } catch (_err) {
          if (delayMs > 0) {
            sleep(delayMs);
          }
        }
      }
      return callApply(fn, callArgs);
    };
  };
});

export const log = createDecorator(function(...args) {
  assert(len(args) <= 1, "log: expected 0 or 1 argument (label)");
  if (len(args) == 1 && args[0] != nil) {
    assert(typeOf(args[0]) == "string", "log: label must be a string");
  }
  var customLabel = len(args) == 1 ? args[0] : nil;
  return function(fn, ctx) {
    var label = customLabel != nil ? customLabel : ctx.name;
    return function(...callArgs) {
      var formattedArgs = arrayJoin(arrayMap(callArgs, function(a) {
        return typeOf(a) == "string" ? jsonStringify(a) : string(a);
      }), ", ");
      print(\`[\${label}] call(\${formattedArgs})\`);
      var res = callApply(fn, callArgs);
      print(\`[\${label}] -> \${string(res)}\`);
      return res;
    };
  };
});

export const timed = createDecorator(function(...args) {
  assert(len(args) <= 1, "timed: expected 0 or 1 argument (label)");
  if (len(args) == 1 && args[0] != nil) {
    assert(typeOf(args[0]) == "string", "timed: label must be a string");
  }
  var customLabel = len(args) == 1 ? args[0] : nil;
  return function(fn, ctx) {
    var label = customLabel != nil ? customLabel : ctx.name;
    return function(...callArgs) {
      var t0 = clock();
      var res = callApply(fn, callArgs);
      var elapsed = clock() - t0;
      print(\`[\${label}] \${elapsed}ms\`);
      return res;
    };
  };
});

export function validate(predicate, ...rest) {
  assert(typeOf(predicate) == "function", "validate: expected predicate function");
  assert(len(rest) <= 1, "validate: expected 1 or 2 arguments (predicate, message)");
  var message = len(rest) == 1 && rest[0] != nil ? string(rest[0]) : "validation failed";
  return function(fn, _ctx) {
    return function(...callArgs) {
      assert(callApply(predicate, callArgs), message);
      return callApply(fn, callArgs);
    };
  };
}

export function catchDefault(...rest) {
  assert(len(rest) <= 1, "catchDefault: expected 0 or 1 argument (fallback)");
  var fallback = len(rest) == 1 ? rest[0] : nil;
  return function(fn, _ctx) {
    return function(...callArgs) {
      try {
        return callApply(fn, callArgs);
      } catch (_err) {
        return fallback;
      }
    };
  };
}
`;

export const VIRTUAL_MODULES: ReadonlyMap<string, string> = new Map([
  [PULSAR_DECORATORS_SPECIFIER, PULSAR_DECORATORS_SOURCE],
]);

export function isVirtualModule(specifier: string): boolean {
  return VIRTUAL_MODULES.has(specifier);
}

export function getVirtualModuleSource(specifier: string): string | undefined {
  return VIRTUAL_MODULES.get(specifier);
}

export const PULSAR_DECORATORS_EXPORTS: readonly {
  name: string;
  kind: "function" | "const";
  params?: string[];
  signature: string;
  doc: string;
}[] = [
  {
    name: "isDecoratorContext",
    kind: "function",
    params: ["v"],
    signature: "isDecoratorContext(v: any): boolean",
    doc: "Returns true when v is a PulsarScript decorator context object.",
  },
  {
    name: "createDecorator",
    kind: "function",
    params: ["builder"],
    signature: "createDecorator(builder: (...args) => (fn, ctx) => fn): function",
    doc: "Wraps a builder function so the resulting decorator works both bare (`@dec`) and with arguments (`@dec(...args)`).",
  },
  {
    name: "compose",
    kind: "function",
    params: ["...decorators"],
    signature: "compose(...decorators: function[]): (fn, ctx) => function",
    doc: "Composes multiple decorators right-to-left (bottom-to-top) into a single decorator.",
  },
  {
    name: "handler",
    kind: "const",
    signature: "@handler / @handler(name?: string)",
    doc: "Registers the decorated function as a host RPC/service handler via `registerHandler`.",
  },
  {
    name: "onEvent",
    kind: "function",
    params: ["eventName"],
    signature: "onEvent(eventName: string): (fn, ctx) => function",
    doc: "Registers the decorated function as a listener for `eventName` via `on`.",
  },
  {
    name: "deprecated",
    kind: "const",
    signature: "@deprecated / @deprecated(message?: string)",
    doc: "Marks a function as deprecated (pass-through at runtime).",
  },
  {
    name: "memoize",
    kind: "const",
    signature: "@memoize / @memoize(maxSize?: number)",
    doc: "Caches return values keyed by serialized arguments, with optional FIFO `maxSize` eviction.",
  },
  {
    name: "once",
    kind: "const",
    signature: "@once",
    doc: "Evaluates the decorated function at most once and caches its first successful return value.",
  },
  {
    name: "retry",
    kind: "const",
    signature: "@retry / @retry(attempts?: number, delayMs?: number)",
    doc: "Retries failed calls up to `attempts` (default 3) with optional `delayMs` sleep between retries.",
  },
  {
    name: "log",
    kind: "const",
    signature: "@log / @log(label?: string)",
    doc: "Prints arguments before calling and the return value after calling the decorated function.",
  },
  {
    name: "timed",
    kind: "const",
    signature: "@timed / @timed(label?: string)",
    doc: "Prints the execution duration in milliseconds using `clock()`.",
  },
  {
    name: "validate",
    kind: "function",
    params: ["predicate", "...rest"],
    signature: "validate(predicate: function, message?: string): (fn, ctx) => function",
    doc: "Asserts `predicate(...args)` is truthy before invoking the decorated function.",
  },
  {
    name: "catchDefault",
    kind: "function",
    params: ["...rest"],
    signature: "catchDefault(fallback?: any): (fn, ctx) => function",
    doc: "Catches runtime errors thrown by the decorated function and returns `fallback` (default `nil`).",
  },
];
