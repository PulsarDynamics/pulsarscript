import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { withHeader } from "../../Bytecode";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { Interpreter } from "../../Interpreter";
import { Lexer } from "../../Lexer";
import { linkModule } from "../../Linker";
import { ParseError, Parser } from "../../Parser";
import { SemanticAnalyzer, SemanticError } from "../../SemanticAnalyzer";
import { toHost } from "../../Values";
import { ImportStmt } from "../../classes/ImportStmt";
import { ExportStmt } from "../../classes/ExportStmt";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";
import pkg from "../../package.json";

const HARNESS_SOURCE = `
import { loadHostRegistry } from "./hostapi.puls";
import { parseSource } from "./parser.puls";
import { hasModuleStatements, linkModule } from "./linker.puls";
import { analyzeProgram } from "./analyzer.puls";

var REGISTRY = nil;

@handler("initRegistry")
function initRegistry(hostApiJson) {
  REGISTRY = loadHostRegistry(hostApiJson);
  return len(REGISTRY.list);
}

@handler("checkProgram")
function checkProgram(entryPath, src, files) {
  var parsed = parseSource(src);
  if (!parsed.ok) {
    return {
      ok: false,
      stage: "parse",
      errors: parsed.errors,
      warnings: [],
      sources: [],
      stmtCount: 0
    };
  }
  var stmts = parsed.statements;
  var sources = [];
  if (hasModuleStatements(stmts)) {
    var linked = linkModule(entryPath, { entrySource: src, files: files });
    if (!linked.ok) {
      return {
        ok: false,
        stage: linked.stage,
        errors: linked.errors,
        warnings: [],
        sources: [],
        stmtCount: 0
      };
    }
    stmts = linked.statements;
    sources = linked.sources;
  }
  var sem = analyzeProgram(stmts, REGISTRY);
  if (!sem.ok) {
    return {
      ok: false,
      stage: "semantic",
      errors: sem.errors,
      warnings: sem.warnings,
      sources: sources,
      stmtCount: len(stmts)
    };
  }
  return {
    ok: true,
    stage: "ok",
    errors: [],
    warnings: sem.warnings,
    sources: sources,
    stmtCount: len(stmts)
  };
}

@handler("linkAndInspect")
function linkAndInspect(entryPath, files) {
  var linked = linkModule(entryPath, { files: files });
  if (!linked.ok) {
    return { ok: false, stage: linked.stage, errors: linked.errors, sources: [], stmts: [] };
  }
  var sem = analyzeProgram(linked.statements, REGISTRY);
  if (!sem.ok) {
    return { ok: false, stage: "semantic", errors: sem.errors, sources: linked.sources, stmts: [] };
  }
  return {
    ok: true,
    stage: "ok",
    errors: [],
    warnings: sem.warnings,
    sources: linked.sources,
    stmtCount: len(linked.statements)
  };
}
`;

let cachedHarness: { bytecodeJson: string; interp: Interpreter } | null = null;
function compileHarness() {
  if (cachedHarness) return cachedHarness;
  const linked = linkModule(resolve("compiler/__linker_analyzer_harness.puls"), {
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

function collectConformanceCases(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectConformanceCases(full));
    } else if (full.endsWith(".puls") && existsSync(full.replace(/\.puls$/, ".expected"))) {
      out.push(full);
    }
  }
  return out.sort();
}

function collectAllPulsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === ".out" || entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectAllPulsFiles(full));
    } else if (full.endsWith(".puls")) {
      out.push(full);
    }
  }
  return out.sort();
}

function buildFilesMap(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of collectAllPulsFiles(dir)) {
    out[f.replace(/\\/g, "/")] = readFileSync(f, "utf8");
  }
  return out;
}

function tsFrontendCheck(entryPath: string, src: string, files?: Record<string, string>): {
  stage: "ok" | "parse" | "semantic";
  message?: string;
  warnings: { line: number; column?: number; message: string }[];
  sources: string[];
} {
  try {
    const tokens = new Lexer(src).scanTokens();
    let stmts = new Parser(tokens).parse();
    let sources: string[] = [];
    if (stmts.some((s) => s instanceof ImportStmt || s instanceof ExportStmt)) {
      const linked = linkModule(entryPath, {
        entrySource: src,
        readFile: files
          ? (absPath: string) => {
              const norm = absPath.replace(/\\/g, "/");
              if (norm in files) return files[norm];
              throw new Error(`ENOENT: ${norm}`);
            }
          : undefined,
      });
      stmts = linked.statements;
      sources = linked.sources;
    }
    const analyzer = new SemanticAnalyzer();
    analyzer.analyze(stmts);
    return { stage: "ok", warnings: analyzer.warnings, sources };
  } catch (err) {
    if (err instanceof ParseError) {
      return { stage: "parse", message: err.message, warnings: [], sources: [] };
    }
    if (err instanceof SemanticError) {
      return { stage: "semantic", message: err.message, warnings: [], sources: [] };
    }
    throw err;
  }
}

describe("Milestone 3: Self-hosted Linker & Semantic Analyzer", () => {
  test("matches TypeScript front-end stage (ok/parse/semantic) across all 312+ conformance cases", async () => {
    const { bytecodeJson } = compileHarness();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson, { maxSteps: 10_000_000, maxDurationMs: 10_000 });

    try {
      const initRes = await session.dispatchHandler("initRegistry", [hostApiJson]);
      expect(initRes.ok).toBe(true);
      expect(initRes.result).toBe(100);

      const conformanceRoot = resolve("tests/conformance");
      const cases = collectConformanceCases(conformanceRoot);
      const conformanceFiles = buildFilesMap(conformanceRoot);
      expect(cases.length).toBeGreaterThanOrEqual(312);

      for (const file of cases) {
        const normPath = file.replace(/\\/g, "/");
        const src = readFileSync(file, "utf8");
        const expected = tsFrontendCheck(normPath, src);

        // Provide directory files when the case uses imports/exports.
        const caseFiles = /\b(import|export)\b/.test(src)
          ? buildFilesMap(dirname(file))
          : conformanceFiles;

        const wasmRaw = await session.dispatchHandler("checkProgram", [normPath, src, caseFiles]);
        if (!wasmRaw.ok) {
          throw new Error(`WASM dispatch failed on ${file}: ${wasmRaw.error}`);
        }
        const got = wasmRaw.result as {
          ok: boolean;
          stage: "ok" | "parse" | "semantic";
          errors: { message: string }[];
          sources: string[];
        };
        if (got.stage !== expected.stage) {
          throw new Error(
            `Stage mismatch on ${file}: expected=${JSON.stringify(expected)}, got=${JSON.stringify(got)}`
          );
        }
        expect(got.stage).toBe(expected.stage);
        if (expected.sources.length > 0) {
          expect(got.sources).toEqual(expected.sources);
        }
      }
    } finally {
      session.dispose();
    }
  }, 30_000);

  test("linker.puls resolves virtual modules, relative paths, diamond init, aliases, and linker errors", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      interp.callHandler("initRegistry", [hostApiJson]);
      await session.dispatchHandler("initRegistry", [hostApiJson]);

      const projectFiles: Record<string, string> = {
        "/app/shared/base.puls": "export var count = 1; export function inc(n) { return n + count; }",
        "/app/lib/left.puls": 'import { inc as addOne } from "../shared/base"; export function f(x) { return addOne(x); }',
        "/app/lib/right.puls": 'import { inc } from "../shared/base.puls"; export function g(x) { return inc(x) * 2; }',
        "/app/main.puls": [
          'import { f } from "./lib/left.puls";',
          'import { g } from "./lib/right";',
          'import { memoize } from "pulsar:decorators";',
          "@memoize",
          "function calc(x) { return f(x) + g(x); }",
          "print(calc(3));",
        ].join("\n"),
      };

      const tmpRoot = mkdtempSync(join(tmpdir(), "pulsar-linker-test-"));
      let tsRef: ReturnType<typeof tsFrontendCheck>;
      try {
        mkdirSync(join(tmpRoot, "shared"), { recursive: true });
        mkdirSync(join(tmpRoot, "lib"), { recursive: true });
        writeFileSync(join(tmpRoot, "shared", "base.puls"), projectFiles["/app/shared/base.puls"]);
        writeFileSync(join(tmpRoot, "lib", "left.puls"), projectFiles["/app/lib/left.puls"]);
        writeFileSync(join(tmpRoot, "lib", "right.puls"), projectFiles["/app/lib/right.puls"]);
        writeFileSync(join(tmpRoot, "main.puls"), projectFiles["/app/main.puls"]);
        tsRef = tsFrontendCheck(join(tmpRoot, "main.puls"), projectFiles["/app/main.puls"]);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
      expect(tsRef.stage).toBe("ok");

      const iVal = toHost(interp.callHandler("linkAndInspect", ["/app/main.puls", projectFiles])) as {
        ok: boolean;
        sources: string[];
        stmtCount: number;
      };
      const wRaw = await session.dispatchHandler("linkAndInspect", ["/app/main.puls", projectFiles]);
      expect(wRaw.ok).toBe(true);
      const wVal = wRaw.result as typeof iVal;

      for (const res of [iVal, wVal]) {
        expect(res.ok).toBe(true);
        expect(res.sources).toEqual(tsRef.sources);
        expect(res.stmtCount).toBeGreaterThan(10);
      }

      const badCases: { entry: string; files: Record<string, string>; expectedSubstr: string }[] = [
        {
          entry: "/bad/cycle_a.puls",
          files: {
            "/bad/cycle_a.puls": 'import { b } from "./cycle_b.puls"; export var a = b;',
            "/bad/cycle_b.puls": 'import { a } from "./cycle_a.puls"; export var b = a;',
          },
          expectedSubstr: "Cyclic import",
        },
        {
          entry: "/bad/missing_mod.puls",
          files: { "/bad/missing_mod.puls": 'import { x } from "./nope.puls";' },
          expectedSubstr: "Cannot find imported module",
        },
        {
          entry: "/bad/missing_exp.puls",
          files: {
            "/bad/util.puls": "export var x = 1;",
            "/bad/missing_exp.puls": 'import { y } from "./util.puls";',
          },
          expectedSubstr: "does not export 'y'",
        },
        {
          entry: "/bad/dup_exp.puls",
          files: { "/bad/dup_exp.puls": "var a = 1; export { a, a };" },
          expectedSubstr: "Duplicate export 'a'",
        },
        {
          entry: "/bad/undef_exp.puls",
          files: { "/bad/undef_exp.puls": "export { ghost };" },
          expectedSubstr: "Undefined exported symbol 'ghost'",
        },
        {
          entry: "/bad/assign_imp.puls",
          files: {
            "/bad/u.puls": "export var arr = [1];",
            "/bad/assign_imp.puls": 'import { arr } from "./u.puls"; arr[0] = 2;',
          },
          expectedSubstr: "Cannot assign to constant 'arr'",
        },
        {
          entry: "/bad/nested_imp.puls",
          files: {
            "/bad/u.puls": "export var x = 1;",
            "/bad/nested_imp.puls": 'function f() { import { x } from "./u.puls"; }',
          },
          expectedSubstr: "only allowed at the top level",
        },
      ];

      for (const bc of badCases) {
        const iBad = toHost(interp.callHandler("linkAndInspect", [bc.entry, bc.files])) as {
          ok: boolean;
          stage: string;
          errors: { message: string }[];
        };
        const wBadRaw = await session.dispatchHandler("linkAndInspect", [bc.entry, bc.files]);
        expect(wBadRaw.ok).toBe(true);
        const wBad = wBadRaw.result as typeof iBad;
        for (const r of [iBad, wBad]) {
          expect(r.ok).toBe(false);
          expect(r.stage).toBe("semantic");
          expect(r.errors[0].message).toContain(bc.expectedSubstr);
        }
      }
    } finally {
      session.dispose();
    }
  });

  test("analyzer.puls emits deprecation warnings matching SemanticAnalyzer.ts", async () => {
    const { bytecodeJson, interp } = compileHarness();
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      const customRegistry = JSON.stringify({
        version: 2,
        functions: [
          {
            name: "oldHost",
            provider: "host",
            capability: "events",
            deprecated: "use newHost instead",
            params: [{ name: "x", type: "any" }],
            returns: "nil",
            doc: "test",
          },
        ],
      });
      interp.callHandler("initRegistry", [customRegistry]);
      await session.dispatchHandler("initRegistry", [customRegistry]);

      const depFiles: Record<string, string> = {
        "/dep/lib.puls": '@deprecated("use v2")\nexport function legacy(a) { return a; }',
        "/dep/main.puls": [
          'import { legacy } from "./lib.puls";',
          "function caller() { return forwardDep() + legacy(1); }",
          '@deprecated("stop calling")',
          "function forwardDep() { return 2; }",
          'oldHost("hi");',
          "print(caller());",
        ].join("\n"),
      };

      const iOut = toHost(interp.callHandler("linkAndInspect", ["/dep/main.puls", depFiles])) as {
        ok: boolean;
        warnings: { line: number; column: number; message: string }[];
      };
      const wRaw = await session.dispatchHandler("linkAndInspect", ["/dep/main.puls", depFiles]);
      expect(wRaw.ok).toBe(true);
      const wOut = wRaw.result as typeof iOut;

      for (const res of [iOut, wOut]) {
        expect(res.ok).toBe(true);
        expect(res.warnings.length).toBe(3);
        expect(res.warnings[0].message).toBe("forwardDep is deprecated: stop calling");
        expect(res.warnings[0].line).toBe(2);
        expect(res.warnings[1].message).toBe("legacy is deprecated: use v2");
        expect(res.warnings[1].line).toBe(2);
        expect(res.warnings[2].message).toBe("oldHost is deprecated: use newHost instead");
        expect(res.warnings[2].line).toBe(5);
      }
    } finally {
      session.dispose();
    }
  });

  test("self-links and self-analyzes compiler/linker.puls and compiler/analyzer.puls on Go WASM VM", async () => {
    const { bytecodeJson } = compileHarness();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson, { maxSteps: 30_000_000, maxDurationMs: 20_000 });

    try {
      await session.dispatchHandler("initRegistry", [hostApiJson]);
      const compilerDir = resolve("compiler");
      const compilerFilesMap = buildFilesMap(compilerDir);

      for (const entryName of ["linker.puls", "analyzer.puls"]) {
        const entryPath = join(compilerDir, entryName).replace(/\\/g, "/");
        const wRaw = await session.dispatchHandler("linkAndInspect", [entryPath, compilerFilesMap]);
        expect(wRaw.ok).toBe(true);
        const wVal = wRaw.result as {
          ok: boolean;
          stage: string;
          errors: unknown[];
          warnings: unknown[];
          sources: string[];
          stmtCount: number;
        };
        expect(wVal.ok).toBe(true);
        expect(wVal.stage).toBe("ok");
        expect(wVal.errors).toEqual([]);
        expect(wVal.warnings).toEqual([]);
        expect(wVal.sources[0]).toBe(entryName);
        expect(wVal.sources.length).toBeGreaterThanOrEqual(4);
      }
    } finally {
      session.dispose();
    }
  }, 20_000);

  test("all compiler/*.puls files format cleanly and pass linter with zero diagnostics", () => {
    const files = collectAllPulsFiles(resolve("compiler"));
    expect(files.length).toBeGreaterThanOrEqual(9);
    for (const fullPath of files) {
      const src = readFileSync(fullPath, "utf8");
      expect(formatPulsarScript(src)).toBe(src);
      expect(lintPulsarScript(src, { filePath: fullPath })).toEqual([]);
    }
  });

  test("analyzer.puls collects multiple semantic errors matching SemanticAnalyzer.ts", async () => {
    const { bytecodeJson } = compileHarness();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);

    try {
      await session.dispatchHandler("initRegistry", [hostApiJson]);
      const src = "var x = y;\nvar z = w;\nconst k = 1;\nk = 2;\n";
      let tsErrors: string[] = [];
      try {
        new SemanticAnalyzer().analyze(new Parser(new Lexer(src).scanTokens()).parse());
      } catch (e) {
        if (e instanceof SemanticError) {
          tsErrors = e.errors.map((err) => err.message);
        }
      }
      const wasmRaw = await session.dispatchHandler("checkProgram", ["/multi.puls", src, {}]);
      expect(wasmRaw.ok).toBe(true);
      const got = wasmRaw.result as { ok: boolean; stage: string; errors: { message: string }[] };
      expect(got.ok).toBe(false);
      expect(got.stage).toBe("semantic");
      expect(got.errors.map((e) => e.message)).toEqual(tsErrors);
      expect(tsErrors.length).toBe(3);
    } finally {
      session.dispose();
    }
  });
});
