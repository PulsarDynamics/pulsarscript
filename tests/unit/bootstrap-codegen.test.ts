import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { BYTECODE_FORMAT, BYTECODE_VERSION, sourceHash, withHeader } from "../../Bytecode";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { linkModule } from "../../Linker";
import { SemanticAnalyzer } from "../../SemanticAnalyzer";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";
import pkg from "../../package.json";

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

function loadExpectedLines(pulsFile: string): string[] {
  const raw = readFileSync(pulsFile.replace(/\.puls$/, ".expected"), "utf8").replace(/\r/g, "");
  return raw === "" ? [] : raw.replace(/\n$/, "").split("\n");
}

function matchesExpected(expected: string[], actual: string[]): boolean {
  if (expected.length !== actual.length) return false;
  return expected.every((e, i) => (e.startsWith("!error") ? actual[i].startsWith(e) : e === actual[i]));
}

let cachedStage1: string | null = null;
function compileStage1Compiler(): string {
  if (cachedStage1) return cachedStage1;
  const entryPath = resolve("compiler/main.puls");
  const entrySource = readFileSync(entryPath, "utf8");
  const linked = linkModule(entryPath, { entrySource });
  const analyzer = new SemanticAnalyzer();
  analyzer.analyze(linked.statements);
  expect(analyzer.warnings).toEqual([]);
  const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
  cachedStage1 = JSON.stringify(withHeader(chunk, entrySource, pkg.version));
  return cachedStage1;
}

describe("Milestone 4: Self-hosted Bytecode v4 Codegen (Stage 1)", () => {
  test("Stage 1 compiler compiles all 312+ conformance cases, passes VerifyModule, and matches .expected on Go WASM VM", async () => {
    const stage1Json = compileStage1Compiler();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    expect(client.verifyModule(stage1Json).ok).toBe(true);

    const session = client.createSession(stage1Json, { maxSteps: 20_000_000, maxDurationMs: 20_000 });
    try {
      const initRes = await session.dispatchHandler("initCompiler", [hostApiJson]);
      expect(initRes.ok).toBe(true);
      expect((initRes.result as { ok: boolean; count: number }).ok).toBe(true);
      expect((initRes.result as { count: number }).count).toBe(100);

      const conformanceRoot = resolve("tests/conformance");
      const cases = collectConformanceCases(conformanceRoot);
      expect(cases.length).toBeGreaterThanOrEqual(312);

      const dirCache = new Map<string, Record<string, string>>();
      for (const file of cases) {
        const normPath = file.replace(/\\/g, "/");
        const src = readFileSync(file, "utf8");
        const expected = loadExpectedLines(file);
        let caseFiles: Record<string, string> = {};
        if (/\b(import|export)\b/.test(src)) {
          const dir = dirname(file);
          if (!dirCache.has(dir)) {
            dirCache.set(dir, buildFilesMap(dir));
          }
          caseFiles = dirCache.get(dir)!;
        }

        const compRaw = await session.dispatchHandler("compileEntry", [
          {
            entryPath: normPath,
            source: src,
            files: caseFiles,
            emitSourcemap: true,
          },
        ]);
        if (!compRaw.ok) {
          throw new Error(`Stage 1 compiler crashed on ${file}: ${compRaw.error}`);
        }
        const comp = compRaw.result as {
          ok: boolean;
          stage: string;
          errors: { message: string }[];
          bytecodeJson: string | null;
        };

        let actual: string[];
        if (!comp.ok) {
          const msg = comp.errors[0]?.message ?? "compile error";
          actual = [`!error: ${comp.stage}: ${msg}`];
        } else {
          expect(comp.bytecodeJson).not.toBeNull();
          const verified = client.verifyModule(comp.bytecodeJson!);
          if (!verified.ok) {
            throw new Error(`VerifyModule failed on ${file}: ${verified.error}`);
          }
          expect(verified.version).toBe(BYTECODE_VERSION);

          const run = await client.runBytecode(comp.bytecodeJson!, {
            mockHost: false,
            autoResumeYield: true,
          });
          actual = [];
          for (const p of run.prints ?? []) {
            for (const line of p.replace(/\r/g, "").split("\n")) {
              actual.push(line);
            }
          }
          if (!run.ok) {
            actual.push(`!error: runtime: ${run.error ?? "unknown error"}`);
          }
        }

        if (!matchesExpected(expected, actual)) {
          throw new Error(
            `Conformance mismatch on ${file}:\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`
          );
        }
      }
    } finally {
      session.dispose();
    }
  }, 60_000);

  test("Stage 1 matches golden bytecode and supports check, emitSourcemap, and debug flags", async () => {
    const stage1Json = compileStage1Compiler();
    const hostApiJson = readFileSync(resolve("vm/hostapi.json"), "utf8");
    const client = await loadPulsarWasmVM();
    const session = client.createSession(stage1Json, { maxSteps: 20_000_000, maxDurationMs: 20_000 });

    try {
      await session.dispatchHandler("initCompiler", [hostApiJson]);

      const goldenDir = resolve("tests/golden");
      const goldenSources = readdirSync(goldenDir)
        .filter((f) => f.endsWith(".puls"))
        .sort();
      expect(goldenSources.length).toBe(10);

      for (const fileName of goldenSources) {
        const src = readFileSync(join(goldenDir, fileName), "utf8");
        const golden = JSON.parse(
          readFileSync(join(goldenDir, fileName.replace(/\.puls$/, ".bytecode.golden.json")), "utf8")
        );

        const compRaw = await session.dispatchHandler("compileEntry", [
          { entryPath: fileName, source: src, emitSourcemap: true },
        ]);
        expect(compRaw.ok).toBe(true);
        const comp = compRaw.result as { ok: boolean; bytecodeJson: string };
        expect(comp.ok).toBe(true);

        const emitted = JSON.parse(comp.bytecodeJson);
        expect(emitted.format).toBe(BYTECODE_FORMAT);
        expect(emitted.version).toBe(BYTECODE_VERSION);
        expect(emitted.compiler).toBe(`pulsarscript ${pkg.version}`);
        expect(emitted.sourceHash).toBe(sourceHash(src));
        expect(emitted.constants).toEqual(golden.constants);
        expect(emitted.code).toEqual(golden.code);
        expect(emitted.functions).toEqual(golden.functions);
        expect(emitted.lineMap).toEqual(golden.lineMap);
      }

      // Check `--check` omits bytecodeJson, `emitSourcemap: false` strips lineMap, `debug: true` emits localNames.
      const sampleSrc = "function f(a) { var b = a + 1; return b; }\nprint(f(2));\n";
      const checkRes = (await session.dispatchHandler("compileEntry", [{ source: sampleSrc, check: true }]))
        .result as { ok: boolean; bytecodeJson: string | null };
      expect(checkRes.ok).toBe(true);
      expect(checkRes.bytecodeJson).toBeNull();

      const strippedRes = (
        await session.dispatchHandler("compileEntry", [{ source: sampleSrc, emitSourcemap: false }])
      ).result as { ok: boolean; bytecodeJson: string };
      const strippedObj = JSON.parse(strippedRes.bytecodeJson);
      expect(strippedObj.lineMap).toBeUndefined();
      expect(strippedObj.sources).toBeUndefined();

      const debugRes = (await session.dispatchHandler("compileEntry", [{ source: sampleSrc, debug: true }]))
        .result as { ok: boolean; bytecodeJson: string };
      const debugObj = JSON.parse(debugRes.bytecodeJson);
      expect(Array.isArray(debugObj.lineMap)).toBe(true);
      expect(debugObj.functions[0].localNames).toEqual(["a", "b"]);
    } finally {
      session.dispose();
    }
  }, 20_000);

  test("all 11 compiler/*.puls files format cleanly and pass linter with zero diagnostics", () => {
    const files = collectAllPulsFiles(resolve("compiler"));
    expect(files.length).toBeGreaterThanOrEqual(11);
    for (const fullPath of files) {
      const src = readFileSync(fullPath, "utf8");
      expect(formatPulsarScript(src)).toBe(src);
      expect(lintPulsarScript(src, { filePath: fullPath })).toEqual([]);
    }
  });
});
