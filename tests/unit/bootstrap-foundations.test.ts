import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sourceHash } from "../../Bytecode";
import { ErrorReporter } from "../../ErrorReporter";
import { HOST_FUNCTIONS, arityError, arityRange } from "../../HostApi";
import { Interpreter } from "../../Interpreter";
import { linkModule } from "../../Linker";
import { SemanticAnalyzer } from "../../SemanticAnalyzer";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { withHeader } from "../../Bytecode";
import { TokenType } from "../../enums/TokenType";
import type { Token } from "../../interfaces/Token";
import { PULSAR_DECORATORS_SOURCE } from "../../stdlib/decorators";
import { toHost } from "../../Values";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";
import pkg from "../../package.json";

const HARNESS_SOURCE = `
import { utf8Bytes, sha256Hex, sourceHash } from "./sha256.puls";
import { TT, KEYWORDS, lookupKeyword, makeToken, makeDiagBag, addError, addWarning, formatError } from "./tokens.puls";
import { loadHostRegistry, lookupHostFunction, arityRange, arityError } from "./hostapi.puls";
import { PULSAR_DECORATORS_SPECIFIER, isVirtualModule, getVirtualModuleSource } from "./stdlib_sources.puls";

@handler("testUtf8AndHash")
function testUtf8AndHash(input) {
  return {
    bytes: utf8Bytes(input),
    sourceHash: sourceHash(input)
  };
}

@handler("testSha256Hex")
function testSha256Hex(input) {
  return sha256Hex(input);
}

@handler("testTokensAndErrors")
function testTokensAndErrors(source, token, message, errorType) {
  var bag0 = makeDiagBag();
  var bag1 = addError(bag0, "parse", token, message);
  var bag2 = addWarning(bag1, 2, 4, "sample warning");
  return {
    tt: TT,
    keywords: KEYWORDS,
    kwVar: lookupKeyword("var"),
    kwOther: lookupKeyword("notAKeyword"),
    madeTok: makeToken("VAR", "var", nil, 1, 1, 1, 4, 0, 3),
    bag0ErrorsLen: len(bag0.errors),
    bag1ErrorsLen: len(bag1.errors),
    bag2WarningsLen: len(bag2.warnings),
    formatted: formatError(source, token, message, errorType)
  };
}

@handler("testHostApi")
function testHostApi(hostApiJson, queries) {
  var reg = loadHostRegistry(hostApiJson);
  var out = [];
  for (var i = 0; i < len(queries); i += 1) {
    var q = queries[i];
    var fn = lookupHostFunction(reg, q.name);
    if (fn == nil) {
      out[len(out)] = { name: q.name, found: false };
    } else {
      var rng = arityRange(fn);
      var errs = [];
      for (var g = 0; g <= 5; g += 1) {
        errs[len(errs)] = arityError(fn, g);
      }
      out[len(out)] = {
        name: q.name,
        found: true,
        provider: fn.provider,
        capability: fn.capability,
        deprecated: fn.deprecated,
        min: rng.min,
        max: rng.max,
        arityErrors: errs
      };
    }
  }
  return {
    version: reg.version,
    count: len(reg.list),
    results: out
  };
}

@handler("testVirtualModules")
function testVirtualModules() {
  return {
    specifier: PULSAR_DECORATORS_SPECIFIER,
    isDec: isVirtualModule("pulsar:decorators"),
    isRel: isVirtualModule("./other.puls"),
    decSource: getVirtualModuleSource("pulsar:decorators"),
    missingSource: getVirtualModuleSource("./other.puls")
  };
}
`;

let cachedHarness: { bytecodeJson: string; interp: Interpreter } | null = null;
function compileHarness() {
  if (cachedHarness) return cachedHarness;
  const linked = linkModule(resolve("compiler/__foundations_harness.puls"), {
    entrySource: HARNESS_SOURCE,
  });
  const analyzer = new SemanticAnalyzer();
  analyzer.analyze(linked.statements);
  const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
  const bytecodeJson = JSON.stringify(withHeader(chunk, HARNESS_SOURCE, pkg.version));
  const interp = new Interpreter();
  interp.interpret(linked.statements, linked.sources);
  cachedHarness = { bytecodeJson, interp };
  return cachedHarness;
}

describe("Milestone 1: Bootstrap foundations", () => {
  test("sha256.puls matches Node SHA-256 & UTF-8 on TS Interpreter and Go WASM VM", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const inputs = [
        "",
        "abc",
        "a".repeat(55),
        "a".repeat(56),
        "a".repeat(63),
        "a".repeat(64),
        "a".repeat(65),
        "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
        "caféß",
        "日本語€",
        "🚀\u{1F600}test",
        readFileSync(resolve("compiler/tokens.puls"), "utf8"),
        readFileSync(resolve("compiler/stdlib_sources.puls"), "utf8"),
      ];

      for (const input of inputs) {
        const expectedHash = sourceHash(input);
        const expectedHex = expectedHash.slice("sha256:".length);
        const expectedBytes = [...Buffer.from(input, "utf8")];

        const interpRes = toHost(interp.callHandler("testUtf8AndHash", [input])) as {
          bytes: number[];
          sourceHash: string;
        };
        expect(interpRes.bytes).toEqual(expectedBytes);
        expect(interpRes.sourceHash).toBe(expectedHash);

        const wasmRes = await session.dispatchHandler("testUtf8AndHash", [input]);
        expect(wasmRes.ok).toBe(true);
        const wasmVal = wasmRes.result as {
          bytes: number[];
          sourceHash: string;
        };
        expect(wasmVal.bytes).toEqual(expectedBytes);
        expect(wasmVal.sourceHash).toBe(expectedHash);

        if (input.length <= 200) {
          const interpHex = toHost(interp.callHandler("testSha256Hex", [input])) as string;
          expect(interpHex).toBe(expectedHex);
          const wasmHexRes = await session.dispatchHandler("testSha256Hex", [input]);
          expect(wasmHexRes.ok).toBe(true);
          expect(wasmHexRes.result).toBe(expectedHex);
        }
      }
    } finally {
      session.dispose();
    }

    const largeInput = readFileSync(resolve("compiler/sha256.puls"), "utf8");
    const largeExpectedHash = sourceHash(largeInput);
    const largeExpectedBytes = [...Buffer.from(largeInput, "utf8")];
    const compilerInterp = new Interpreter({ limits: { maxSteps: 20_000_000, timeoutMs: 30_000 } });
    const linked = linkModule(resolve("compiler/__foundations_harness.puls"), { entrySource: HARNESS_SOURCE });
    compilerInterp.interpret(linked.statements, linked.sources);
    const largeInterpRes = toHost(compilerInterp.callHandler("testUtf8AndHash", [largeInput])) as {
      bytes: number[];
      sourceHash: string;
    };
    expect(largeInterpRes.bytes).toEqual(largeExpectedBytes);
    expect(largeInterpRes.sourceHash).toBe(largeExpectedHash);

    const compilerSession = client.createSession(bytecodeJson, { maxSteps: 20_000_000, maxDurationMs: 30_000 });
    try {
      const largeWasmRes = await compilerSession.dispatchHandler("testUtf8AndHash", [largeInput]);
      expect(largeWasmRes.ok).toBe(true);
      const largeWasmVal = largeWasmRes.result as {
        bytes: number[];
        sourceHash: string;
      };
      expect(largeWasmVal.bytes).toEqual(largeExpectedBytes);
      expect(largeWasmVal.sourceHash).toBe(largeExpectedHash);
    } finally {
      compilerSession.dispose();
    }
  }, 15_000);

  test("tokens.puls matches TokenType, keywords, value-semantic bags, and ErrorReporter", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const sampleSrc = "var a = 1;\r\n\tvar b = @;\r\nprint(a);";
      const tokenCases: { tok: Token; msg: string; kind: "Parse" | "Semantic" | "Runtime" }[] = [
        {
          tok: { type: TokenType.VAR, lexeme: "var", literal: null, line: 1, column: 1 },
          msg: "First line with column.",
          kind: "Parse",
        },
        {
          tok: { type: TokenType.AT, lexeme: "@", literal: null, line: 2, column: 10, file: "mod.puls" },
          msg: "Middle line with tab and file.",
          kind: "Parse",
        },
        {
          tok: {
            type: TokenType.IDENTIFIER,
            lexeme: "__m1$print",
            originalLexeme: "print",
            literal: null,
            line: 3,
            file: "util.puls",
          },
          msg: "Last line without column and originalLexeme.",
          kind: "Semantic",
        },
        {
          tok: { type: TokenType.EOF, lexeme: "", literal: null, line: 0, column: 0 },
          msg: "General line zero error.",
          kind: "Runtime",
        },
      ];

      for (const tc of tokenCases) {
        const expectedFormatted = new ErrorReporter(sampleSrc).formatError(tc.tok, tc.msg, tc.kind);
        const args = [sampleSrc, tc.tok, tc.msg, tc.kind];

        const interpVal = toHost(interp.callHandler("testTokensAndErrors", args)) as {
          tt: Record<string, string>;
          keywords: Record<string, string>;
          kwVar: string | null;
          kwOther: string | null;
          bag0ErrorsLen: number;
          bag1ErrorsLen: number;
          bag2WarningsLen: number;
          formatted: string;
        };
        expect(Object.keys(interpVal.tt).sort()).toEqual(Object.keys(TokenType).sort());
        for (const k of Object.keys(TokenType)) {
          expect(interpVal.tt[k]).toBe(TokenType[k as keyof typeof TokenType]);
        }
        expect(Object.keys(interpVal.keywords).length).toBe(18);
        expect(interpVal.kwVar).toBe("VAR");
        expect(interpVal.kwOther).toBeNull();
        expect(interpVal.bag0ErrorsLen).toBe(0);
        expect(interpVal.bag1ErrorsLen).toBe(1);
        expect(interpVal.bag2WarningsLen).toBe(1);
        expect(interpVal.formatted).toBe(expectedFormatted);

        const wasmRes = await session.dispatchHandler("testTokensAndErrors", args);
        expect(wasmRes.ok).toBe(true);
        const wasmVal = wasmRes.result as typeof interpVal;
        expect(wasmVal.formatted).toBe(expectedFormatted);
        expect(wasmVal.bag0ErrorsLen).toBe(0);
        expect(wasmVal.bag1ErrorsLen).toBe(1);
        expect(wasmVal.bag2WarningsLen).toBe(1);
      }
    } finally {
      session.dispose();
    }
  });

  test("hostapi.puls dynamically loads vm/hostapi.json with exact arity & deprecation parity", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
      const queries = [...HOST_FUNCTIONS.map((f) => ({ name: f.name })), { name: "notAFunction" }];

      const interpVal = toHost(interp.callHandler("testHostApi", [hostApiJson, queries])) as {
        version: number;
        count: number;
        results: Array<{
          name: string;
          found: boolean;
          provider?: string;
          capability?: string | null;
          deprecated?: string | null;
          min?: number;
          max?: number;
          arityErrors?: (string | null)[];
        }>;
      };
      const wasmRes = await session.dispatchHandler("testHostApi", [hostApiJson, queries]);
      expect(wasmRes.ok).toBe(true);
      const wasmVal = wasmRes.result as typeof interpVal;

      for (const val of [interpVal, wasmVal]) {
        expect(val.count).toBe(HOST_FUNCTIONS.length);
        for (let i = 0; i < HOST_FUNCTIONS.length; i++) {
          const expectedFn = HOST_FUNCTIONS[i];
          const got = val.results[i];
          const expectedRange = arityRange(expectedFn);
          expect(got.found).toBe(true);
          expect(got.provider).toBe(expectedFn.provider);
          expect(got.min).toBe(expectedRange.min);
          expect(got.max).toBe(expectedRange.max === Infinity ? -1 : expectedRange.max);
          for (let g = 0; g <= 5; g++) {
            expect(got.arityErrors![g]).toBe(arityError(expectedFn, g));
          }
        }
        const unknown = val.results[HOST_FUNCTIONS.length];
        expect(unknown.found).toBe(false);
      }

      // Synthetic registry entry with deprecated metadata
      const syntheticJson = JSON.stringify({
        version: 2,
        functions: [
          {
            name: "oldCall",
            provider: "host",
            capability: "events",
            deprecated: "use newCall instead",
            params: [{ name: "x", type: "any" }],
            returns: "nil",
            doc: "deprecated test",
          },
        ],
      });
      const synWasm = await session.dispatchHandler("testHostApi", [syntheticJson, [{ name: "oldCall" }]]);
      expect(synWasm.ok).toBe(true);
      const synRes = synWasm.result as typeof interpVal;
      expect(synRes.results[0].deprecated).toBe("use newCall instead");
      expect(synRes.results[0].capability).toBe("events");
    } finally {
      session.dispose();
    }
  });

  test("stdlib_sources.puls matches stdlib/decorators.ts character-for-character", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const interpVal = toHost(interp.callHandler("testVirtualModules", [])) as {
        specifier: string;
        isDec: boolean;
        isRel: boolean;
        decSource: string;
        missingSource: string | null;
      };
      const wasmRes = await session.dispatchHandler("testVirtualModules", []);
      expect(wasmRes.ok).toBe(true);
      const wasmVal = wasmRes.result as typeof interpVal;

      for (const val of [interpVal, wasmVal]) {
        expect(val.specifier).toBe("pulsar:decorators");
        expect(val.isDec).toBe(true);
        expect(val.isRel).toBe(false);
        expect(val.decSource).toBe(PULSAR_DECORATORS_SOURCE);
        expect(val.missingSource).toBeNull();
      }
    } finally {
      session.dispose();
    }
  });

  test("compiler/*.puls files format cleanly and pass linter with zero diagnostics", () => {
    const files = [
      "compiler/sha256.puls",
      "compiler/tokens.puls",
      "compiler/hostapi.puls",
      "compiler/stdlib_sources.puls",
    ];
    for (const relPath of files) {
      const src = readFileSync(resolve(relPath), "utf8");
      expect(formatPulsarScript(src)).toBe(src);
      expect(lintPulsarScript(src, { filePath: resolve(relPath) })).toEqual([]);
    }
  });
});
