import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { withHeader } from "../../Bytecode";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { Interpreter } from "../../Interpreter";
import { Lexer } from "../../Lexer";
import { linkModule } from "../../Linker";
import { ParseError, Parser } from "../../Parser";
import { SemanticAnalyzer } from "../../SemanticAnalyzer";
import { toHost } from "../../Values";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";
import pkg from "../../package.json";

const HARNESS_SOURCE = `
import { tokenize } from "./lexer.puls";
import { parseSource } from "./parser.puls";
import { classifyBuiltinDecorator } from "./ast.puls";

@handler("testTokenize")
function testTokenize(src) {
  return tokenize(src);
}

@handler("testParseSummary")
function testParseSummary(src) {
  var res = parseSource(src);
  var errs = [];
  for (var i = 0; i < len(res.errors); i += 1) {
    var e = res.errors[i];
    errs[len(errs)] = { line: e.line, column: e.column, message: e.message };
  }
  return {
    ok: res.ok,
    stmtCount: len(res.statements),
    errors: errs
  };
}

@handler("testParseAst")
function testParseAst(src) {
  return parseSource(src);
}

@handler("testClassifyDecorators")
function testClassifyDecorators(src, shadowedList) {
  var res = parseSource(src);
  if (!res.ok || len(res.statements) == 0) {
    return { ok: false, results: [] };
  }
  var stmt = res.statements[0];
  if (stmt.kind == "ExportStmt") {
    stmt = stmt.declaration;
  }
  var isShadowed = function(name) {
    for (var i = 0; i < len(shadowedList); i += 1) {
      if (shadowedList[i] == name) {
        return true;
      }
    }
    return false;
  };
  var out = [];
  for (var j = 0; j < len(stmt.decorators); j += 1) {
    out[len(out)] = classifyBuiltinDecorator(stmt.decorators[j], isShadowed);
  }
  return { ok: true, results: out };
}
`;

let cachedHarness: { bytecodeJson: string; interp: Interpreter } | null = null;
function compileHarness() {
  if (cachedHarness) return cachedHarness;
  const linked = linkModule(resolve("compiler/__lexer_parser_harness.puls"), {
    entrySource: HARNESS_SOURCE,
  });
  new SemanticAnalyzer().analyze(linked.statements);
  const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
  const bytecodeJson = JSON.stringify(withHeader(chunk, HARNESS_SOURCE, pkg.version));
  const interp = new Interpreter({ limits: { maxSteps: 20_000_000, timeoutMs: 30_000 } });
  interp.interpret(linked.statements, linked.sources);
  cachedHarness = { bytecodeJson, interp };
  return cachedHarness;
}

function collectPulsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === ".out" || entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectPulsFiles(full));
    } else if (full.endsWith(".puls")) {
      out.push(full);
    }
  }
  return out.sort();
}

function tsLex(src: string): { ok: boolean; tokens: { type: string; lexeme: string; literal: unknown; line: number; column?: number }[] } {
  try {
    const toks = new Lexer(src).scanTokens();
    return {
      ok: true,
      tokens: toks.map((t) => ({
        type: t.type,
        lexeme: t.lexeme,
        literal: t.literal ?? null,
        line: t.line,
        column: t.column,
      })),
    };
  } catch (err) {
    if (err instanceof ParseError) {
      return { ok: false, tokens: [] };
    }
    throw err;
  }
}

function tsParse(src: string): { ok: boolean; errorCount: number } {
  try {
    const toks = new Lexer(src).scanTokens();
    new Parser(toks).parse();
    return { ok: true, errorCount: 0 };
  } catch (err) {
    if (err instanceof ParseError) {
      return { ok: false, errorCount: err.errors.length > 0 ? err.errors.length : 1 };
    }
    throw err;
  }
}

describe("Milestone 2: Self-hosted Lexer, AST & Pratt Parser", () => {
  test("lexer.puls matches Lexer.ts token-for-token and rejects identical lexical errors", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const sample = [
        "// Line comment",
        "/* Multi-line",
        "   block comment */",
        "var a = 0x10AF + 1.5e-2 + 2E+3 + 1.;",
        'const s = "hi\\n\\t\\r\\\\\\"\\u{1F600}";',
        'var t = `head ${ { k: `inner ${a + 1}` } } tail\\$\\``;',
        "a += 1; a -= 2; a *= 3; a /= 4; a %= 5;",
        "function f(x, ...rest) {",
        "  return x >= 1 && x <= 10 || x != 0 ? !false : nil;",
        "}",
        '@handler("go")',
        "export function g() {}",
      ].join("\n");
      const expected = tsLex(sample);
      expect(expected.ok).toBe(true);

      const interpRes = toHost(interp.callHandler("testTokenize", [sample])) as {
        ok: boolean;
        tokens: { type: string; lexeme: string; literal: unknown; line: number; column: number }[];
        comments: { kind: string; text: string }[];
      };
      const wasmRaw = await session.dispatchHandler("testTokenize", [sample]);
      expect(wasmRaw.ok).toBe(true);
      const wasmRes = wasmRaw.result as typeof interpRes;

      for (const res of [interpRes, wasmRes]) {
        expect(res.ok).toBe(true);
        expect(res.comments.length).toBe(2);
        expect(res.comments[0].kind).toBe("line");
        expect(res.comments[1].kind).toBe("block");
        expect(res.tokens.length).toBe(expected.tokens.length);
        for (let i = 0; i < expected.tokens.length; i++) {
          expect(res.tokens[i].type).toBe(expected.tokens[i].type);
          expect(res.tokens[i].lexeme).toBe(expected.tokens[i].lexeme);
          expect(res.tokens[i].literal).toBe(expected.tokens[i].literal);
          expect(res.tokens[i].line).toBe(expected.tokens[i].line);
          expect(res.tokens[i].column).toBe(expected.tokens[i].column!);
        }
      }

      const badInputs = [
        "&",
        "|",
        "$",
        "/* unterminated",
        '"unterminated',
        "`unterminated",
        "`unterminated ${1}",
        '"\\q"',
        '"\\$"',
        '"\\`"',
        '"\\u1234"',
        '"\\u{}"',
        '"\\u{zzzz}"',
        '"\\u{110000}"',
        '"\\u{D800}"',
        '"\\u{1234567}"',
        "0x",
        "1e",
        "1e+",
        "'single'",
      ];
      for (const bad of badInputs) {
        expect(tsLex(bad).ok).toBe(false);
        const iBad = toHost(interp.callHandler("testTokenize", [bad])) as { ok: boolean; errors: { message: string }[] };
        const wBadRaw = await session.dispatchHandler("testTokenize", [bad]);
        expect(wBadRaw.ok).toBe(true);
        const wBad = wBadRaw.result as { ok: boolean; errors: { message: string }[] };
        expect(iBad.ok).toBe(false);
        expect(iBad.errors.length).toBeGreaterThanOrEqual(1);
        expect(wBad.ok).toBe(false);
        expect(wBad.errors.length).toBeGreaterThanOrEqual(1);
        if (bad === "'single'") {
          expect(wBad.errors[0].message).toContain("double quotes");
        }
      }

      const jsIsmCases = [
        { src: "let x = 1;", substr: "PulsarScript uses 'var' or 'const'" },
        { src: "var f = (a) => a + 1;", substr: "Arrow functions ('=>')" },
        { src: "var x = 1;\nx++;", substr: "'++' is not supported" },
        { src: "var x = 1;\nx--;", substr: "'--' is not supported" },
      ];
      for (const jc of jsIsmCases) {
        const wRes = await session.dispatchHandler("testParseSummary", [jc.src]);
        expect(wRes.ok).toBe(true);
        const got = wRes.result as { ok: boolean; errors: { message: string }[] };
        expect(got.ok).toBe(false);
        expect(got.errors[0].message).toContain(jc.substr);
      }
    } finally {
      session.dispose();
    }
  });

  test("parser.puls achieves 100% accept/reject parity across all conformance, example, and compiler .puls files", async () => {
    const { bytecodeJson } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson, { maxSteps: 10_000_000, maxDurationMs: 10_000 });

    try {
      const conformanceFiles = collectPulsFiles(resolve("tests/conformance"));
      const exampleFiles = collectPulsFiles(resolve("examples"));
      const compilerFiles = collectPulsFiles(resolve("compiler"));

      expect(conformanceFiles.length).toBeGreaterThanOrEqual(312);
      expect(compilerFiles.length).toBeGreaterThanOrEqual(7);

      const checkCorpus = async (files: string[], targetSession: typeof session) => {
        for (const file of files) {
          const src = readFileSync(file, "utf8");
          const expected = tsParse(src);
          const wasmRaw = await targetSession.dispatchHandler("testParseSummary", [src]);
          if (!wasmRaw.ok) {
            throw new Error(`WASM dispatch failed on ${file}: ${wasmRaw.error}`);
          }
          const got = wasmRaw.result as { ok: boolean; stmtCount: number; errors: { line: number; message: string }[] };
          if (got.ok !== expected.ok || (!expected.ok && got.errors.length !== expected.errorCount)) {
            throw new Error(
              `Parity mismatch on ${file}: expected=${JSON.stringify(expected)}, got=${JSON.stringify(got)}`
            );
          }
          expect(got.ok).toBe(expected.ok);
          if (!expected.ok) {
            expect(got.errors.length).toBe(expected.errorCount);
          }
        }
      };

      await checkCorpus([...conformanceFiles, ...exampleFiles], session);
      const compilerSession = client.createSession(bytecodeJson, { maxSteps: 25_000_000, maxDurationMs: 20_000 });
      try {
        await checkCorpus(compilerFiles, compilerSession);
      } finally {
        compilerSession.dispose();
      }
    } finally {
      session.dispose();
    }
  }, 30_000);

  test("Pratt parser handles 50-level nested parentheses within Go VM default maxCallDepth", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const deepSrc = "var x = " + "(".repeat(50) + "1 + 2" + ")".repeat(50) + ";";
      const interpRes = toHost(interp.callHandler("testParseSummary", [deepSrc])) as { ok: boolean; stmtCount: number };
      const wasmRaw = await session.dispatchHandler("testParseSummary", [deepSrc]);
      expect(wasmRaw.ok).toBe(true);
      const wasmRes = wasmRaw.result as { ok: boolean; stmtCount: number };
      expect(interpRes.ok).toBe(true);
      expect(interpRes.stmtCount).toBe(1);
      expect(wasmRes.ok).toBe(true);
      expect(wasmRes.stmtCount).toBe(1);
    } finally {
      session.dispose();
    }
  });

  test("AST structure and classifyBuiltinDecorator match TypeScript reference", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const astSrc = `
1 + 2 * 3;
a ? b : c ? d : e;
o.a[i] += 2;
@handler("x")
@memoize
export function f(a, ...rest) {}
for (const k of obj) { try { break; } catch (err) { continue; } }
import { x as y } from "./u.puls";
`;
      const iAst = toHost(interp.callHandler("testParseAst", [astSrc])) as {
        ok: boolean;
        statements: Record<string, any>[];
      };
      const wRaw = await session.dispatchHandler("testParseAst", [astSrc]);
      expect(wRaw.ok).toBe(true);
      const wAst = wRaw.result as typeof iAst;

      for (const ast of [iAst, wAst]) {
        expect(ast.ok).toBe(true);
        expect(ast.statements.length).toBe(6);

        // 1 + 2 * 3
        const s0 = ast.statements[0];
        expect(s0.kind).toBe("ExpressionStmt");
        expect(s0.expression.kind).toBe("Binary");
        expect(s0.expression.operator.type).toBe("PLUS");
        expect(s0.expression.right.kind).toBe("Binary");
        expect(s0.expression.right.operator.type).toBe("STAR");

        // right-associative ternary
        const s1 = ast.statements[1];
        expect(s1.expression.kind).toBe("TernaryExpr");
        expect(s1.expression.elseBranch.kind).toBe("TernaryExpr");

        // o.a[i] += 2
        const s2 = ast.statements[2];
        expect(s2.expression.kind).toBe("SetIndex");
        expect(s2.expression.operator.type).toBe("PLUS");
        expect(s2.expression.target.kind).toBe("IndexExpr");
        expect(s2.expression.target.object.kind).toBe("IndexExpr");
        expect(s2.expression.target.object.member).toBe(true);

        // stacked decorators + export + restParam
        const s3 = ast.statements[3];
        expect(s3.kind).toBe("ExportStmt");
        expect(s3.declaration.kind).toBe("FunctionStmt");
        expect(s3.declaration.decorators.length).toBe(2);
        expect(s3.declaration.restParam.lexeme).toBe("rest");
        expect(s3.declaration.line).toBe(5);

        // for..of + try/catch + break/continue
        const s4 = ast.statements[4];
        expect(s4.kind).toBe("ForOfStmt");
        expect(s4.isConst).toBe(true);
        expect(s4.body.kind).toBe("BlockStmt");
        expect(s4.body.statements[0].kind).toBe("TryCatchStmt");
        expect(s4.body.statements[0].catchParam).toBe("err");

        // import
        const s5 = ast.statements[5];
        expect(s5.kind).toBe("ImportStmt");
        expect(s5.specifiers[0].imported.lexeme).toBe("x");
        expect(s5.specifiers[0].local.lexeme).toBe("y");
      }

      // classifyBuiltinDecorator: unshadowed vs shadowed
      const decSrc = '@handler @handler("rpc") @on("tick") @deprecated("old") @custom(1) function target() {}';
      const unshadowedWasm = await session.dispatchHandler("testClassifyDecorators", [decSrc, []]);
      expect(unshadowedWasm.ok).toBe(true);
      const uRes = (unshadowedWasm.result as { results: { kind: string; nameExpr?: any; eventExpr?: any; messageExpr?: any }[] }).results;
      expect(uRes.map((r) => r.kind)).toEqual(["handler", "handler", "on", "deprecated", "custom"]);
      expect(uRes[0].nameExpr).toBeNull();
      expect(uRes[1].nameExpr.value).toBe("rpc");
      expect(uRes[2].eventExpr.value).toBe("tick");
      expect(uRes[3].messageExpr.value).toBe("old");

      const shadowedWasm = await session.dispatchHandler("testClassifyDecorators", [decSrc, ["handler", "deprecated"]]);
      expect(shadowedWasm.ok).toBe(true);
      const sRes = (shadowedWasm.result as { results: { kind: string }[] }).results;
      expect(sRes.map((r) => r.kind)).toEqual(["custom", "custom", "on", "custom", "custom"]);
    } finally {
      session.dispose();
    }
  });

  test("all compiler/*.puls files format cleanly and pass linter with zero diagnostics", () => {
    const files = collectPulsFiles(resolve("compiler"));
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const fullPath of files) {
      const src = readFileSync(fullPath, "utf8");
      expect(formatPulsarScript(src)).toBe(src);
      expect(lintPulsarScript(src, { filePath: fullPath })).toEqual([]);
    }
  });
});
