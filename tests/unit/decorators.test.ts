import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Lexer } from "../../Lexer";
import { Parser } from "../../Parser";
import { SemanticAnalyzer } from "../../SemanticAnalyzer";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { withHeader } from "../../Bytecode";
import { Interpreter } from "../../Interpreter";
import { linkModule } from "../../Linker";
import { ImportStmt } from "../../classes/ImportStmt";
import { ExportStmt } from "../../classes/ExportStmt";
import { PULSAR_DECORATORS_SOURCE } from "../../stdlib/decorators";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { getCompletions, getDefinition, getDiagnostics, getHover } from "../../lsp/analysis";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";
import { compileAndRun, compileForWasm } from "../../scripts/browser-runtime-entry";
import { toHost } from "../../Values";
import pkg from "../../package.json";

function compileProgram(src: string, filePath = "<test>.puls") {
  const tokens = new Lexer(src).scanTokens();
  let stmts = new Parser(tokens).parse();
  let sources = [filePath];
  if (stmts.some((s) => s instanceof ImportStmt || s instanceof ExportStmt)) {
    const linked = linkModule(filePath, { entrySource: src });
    stmts = linked.statements;
    sources = linked.sources;
  }
  const analyzer = new SemanticAnalyzer();
  analyzer.analyze(stmts);
  const chunk = BytecodeCompiler.compile(stmts, sources, { debug: true });
  return {
    stmts,
    sources,
    warnings: analyzer.warnings,
    bytecodeJson: JSON.stringify(withHeader(chunk, src, pkg.version)),
  };
}

describe("Decorators & pulsar:decorators library", () => {
  test("PULSAR_DECORATORS_SOURCE parses, formats cleanly, and lints with zero diagnostics", () => {
    expect(() => formatPulsarScript(PULSAR_DECORATORS_SOURCE)).not.toThrow();
    const diags = lintPulsarScript(PULSAR_DECORATORS_SOURCE, { filePath: "decorators.puls" });
    expect(diags).toEqual([]);
  });

  test("@deprecated emits SemanticAnalyzer warnings in single-file, local scope, and cross-module", () => {
    const src = `
@deprecated("use addV2")
function addV1(a, b) {
  return a + b;
}

function outer() {
  @deprecated
  function localOld() {
    return 1;
  }
  return localOld();
}

print(addV1(1, 2));
print(outer());
`;
    const { warnings } = compileProgram(src);
    expect(warnings.length).toBe(2);
    expect(warnings.some((w) => w.message.includes("addV1 is deprecated: use addV2"))).toBe(true);
    expect(warnings.some((w) => w.message.includes("localOld is deprecated."))).toBe(true);

    // Cross-module deprecation warning
    const dir = mkdtempSync(join(tmpdir(), "pulsar-dec-dep-"));
    try {
      const libPath = join(dir, "lib.puls");
      const mainPath = join(dir, "main.puls");
      writeFileSync(
        libPath,
        `@deprecated("legacy helper")\nexport function legacyFn() { return 42; }\n`
      );
      const mainSrc = `import { legacyFn } from "./lib.puls";\nprint(legacyFn());\n`;
      writeFileSync(mainPath, mainSrc);
      const res = compileProgram(mainSrc, mainPath);
      expect(res.warnings.length).toBe(1);
      expect(res.warnings[0].message).toContain("legacyFn is deprecated: legacy helper");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("@handler, stacked @handler + @memoize, and @on dispatch on Interpreter and Go WASM VM", async () => {
    const src = `
import { memoize } from "pulsar:decorators";

var computeCount = 0;
var eventsSeen = [];

@handler
@memoize
function square(n) {
  computeCount += 1;
  return n * n;
}

@handler("stats")
function getStats() {
  return { count: computeCount, events: eventsSeen };
}

@on("note.saved")
function handleSaved(payload) {
  eventsSeen[len(eventsSeen)] = payload;
}

@on("ping")
function handlePing() {
  eventsSeen[len(eventsSeen)] = "pong";
}
`;
    const { stmts, sources, bytecodeJson } = compileProgram(src);

    // TypeScript Interpreter
    const interp = new Interpreter();
    interp.interpret(stmts, sources);
    expect(interp.handlerNames().sort()).toEqual(["square", "stats"]);
    expect(interp.eventListenerNames()).toEqual(["note.saved", "ping"]);
    expect(interp.callHandler("square", [6])).toBe(36);
    expect(interp.callHandler("square", [6])).toBe(36);
    interp.dispatchEvent("note.saved", { id: "n1" });
    interp.dispatchEvent("ping", null);
    const stats = toHost(interp.callHandler("stats", [])) as { count: number; events: unknown[] };
    expect(stats.count).toBe(1);
    expect(stats.events).toEqual([{ id: "n1" }, "pong"]);

    // Go WASM VM
    const client = await loadPulsarWasmVM();
    const session = client.createSession(bytecodeJson);
    try {
      expect(session.handlers.sort()).toEqual(["square", "stats"]);
      const r1 = await session.dispatchHandler("square", [7]);
      const r2 = await session.dispatchHandler("square", [7]);
      expect(r1.ok).toBe(true);
      expect(r1.result).toBe(49);
      expect(r2.result).toBe(49);
      const st = await session.dispatchHandler("stats", []);
      expect(st.ok).toBe(true);
      expect((st.result as { count: number }).count).toBe(1);
    } finally {
      session.dispose();
    }
  });

  test("@timed logs elapsed milliseconds and preserves return value in browser runtime & WASM", async () => {
    const src = `
import { timed } from "pulsar:decorators";

@timed("WORK")
function work(x) {
  return x + 10;
}

print(work(5));
`;
    const runRes = compileAndRun(src);
    expect(runRes.ok).toBe(true);
    const lines = runRes.output.split("\n");
    expect(lines[0]).toMatch(/^\[WORK\] \d+ms$/);
    expect(lines[1]).toBe("15");

    const wasmCompile = compileForWasm(src);
    expect(wasmCompile.ok).toBe(true);
    const client = await loadPulsarWasmVM();
    const wasmRun = await client.runBytecode(wasmCompile.bytecodeJson!);
    expect(wasmRun.ok).toBe(true);
    expect(wasmRun.prints[0]).toMatch(/^\[WORK\] \d+ms$/);
    expect(wasmRun.prints[1]).toBe("15");
  });

  test("formatter formats decorators, export ordering, and ...rest idempotently", () => {
    const raw = `export @handler("rpc") @memoize(10) function compute(a, ...rest){return [a,rest];}\n`;
    const formatted = formatPulsarScript(raw);
    expect(formatted).toBe(
      `@handler("rpc")\n@memoize(10)\nexport function compute(a, ...rest) {\n  return [a, rest];\n}\n`
    );
    expect(formatPulsarScript(formatted)).toBe(formatted);

    const exprRaw = `var f = function named(x, ...ys) { return [x, ys]; };\n`;
    expect(formatPulsarScript(formatPulsarScript(exprRaw))).toBe(formatPulsarScript(exprRaw));
  });

  test("linter handles @handler/@on used tracking, @deprecated warnings, and variadic arity", () => {
    const src = `
@handler
function rpcEndpoint(a, ...rest) {
  return [a, rest];
}

@on("tick")
function onTick(ev) {
  print(ev);
}

@deprecated("use rpcEndpoint")
function legacyCall() {
  return 1;
}

print(rpcEndpoint(1));
print(rpcEndpoint(1, 2, 3));
print(legacyCall());
`;
    const diags = lintPulsarScript(src);
    expect(diags.filter((d) => d.rule === "no-unused-vars")).toEqual([]);
    expect(diags.filter((d) => d.rule === "wrong-arity")).toEqual([]);
    const depDiags = diags.filter((d) => d.rule === "deprecated-function");
    expect(depDiags).toHaveLength(1);
    expect(depDiags[0].message).toContain("legacyCall is deprecated: use rpcEndpoint");
  });

  test("LSP provides hover, completions, diagnostics, and safe definitions for decorators and pulsar:decorators", () => {
    const src = `import { memoize } from "pulsar:decorators";\n\n@handler\n@memoize\nfunction add(a, ...rest) {\n  return a + len(rest);\n}\n\nprint(add(1, 2));\n`;
    const uri = "file:///app/main.puls";

    const diags = getDiagnostics(uri, src);
    expect(diags.filter((d) => d.severity === 1)).toEqual([]);

    const completions = getCompletions(uri, src, { line: 2, character: 1 });
    expect(completions.some((c) => c.label === "handler")).toBe(true);
    expect(completions.some((c) => c.label === "on")).toBe(true);
    expect(completions.some((c) => c.label === "deprecated")).toBe(true);

    const hoverHandler = getHover(uri, src, { line: 2, character: 2 });
    expect(hoverHandler?.contents.value).toContain("@handler");

    const hoverMemoize = getHover(uri, src, { line: 3, character: 2 });
    expect(hoverMemoize?.contents.value).toContain("pulsar:decorators");
    expect(hoverMemoize?.contents.value).toContain("FIFO");

    // Virtual module definitions return null cleanly without throwing
    expect(getDefinition(uri, src, { line: 0, character: 25 })).toBeNull();
    expect(getDefinition(uri, src, { line: 3, character: 2 })).toBeNull();
  });
});
