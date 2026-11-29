import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { withHeader } from "../../Bytecode";
import { BytecodeCompiler } from "../../BytecodeCompiler";
import { Interpreter } from "../../Interpreter";
import { linkModule } from "../../Linker";
import { SemanticAnalyzer } from "../../SemanticAnalyzer";
import { toHost } from "../../Values";
import type { FileEntry, IOBridge } from "../../interfaces/IO";
import pkg from "../../package.json";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { validateManifest } from "../../tools/manifest-validator";
import { loadPulsarWasmVM } from "../../wasm/pulsar-wasm";

function extractMarkdownCodeBlocks(markdown: string): { lang: string; code: string }[] {
  const blocks: { lang: string; code: string }[] = [];
  const re = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    blocks.push({ lang: m[1].toLowerCase(), code: m[2].trimEnd() });
  }
  return blocks;
}

describe("Generated docs site and First-App Guide (DX-06)", () => {
  test("first-app-guide.md builds, lints, compiles, and runs largestFiles on TS Interpreter and Go WASM VM", async () => {
    const guide = readFileSync(resolve("docs/first-app-guide.md"), "utf8");

    expect(guide).not.toContain('trim(ch) == ""');
    expect(guide).toContain("\\n");

    const blocks = extractMarkdownCodeBlocks(guide);
    const jsonBlock = blocks.find((b) => b.lang === "json" && b.code.includes("com.example.disk-peek"));
    const formatBlock = blocks.find((b) => b.lang === "puls" && b.code.includes("export function formatSummary"));
    const mainBlock = blocks.find((b) => b.lang === "puls" && b.code.includes('registerHandler("largestFiles"'));

    expect(jsonBlock).toBeDefined();
    expect(formatBlock).toBeDefined();
    expect(mainBlock).toBeDefined();

    const manifestObj = JSON.parse(jsonBlock!.code);
    const validation = validateManifest(manifestObj);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);

    const tmpRoot = mkdtempSync(join(tmpdir(), "pulsar-guide-app-"));
    try {
      const scriptsDir = join(tmpRoot, "scripts");
      mkdirSync(scriptsDir, { recursive: true });
      const manifestPath = join(tmpRoot, "AppManifest.json");
      const formatPath = join(scriptsDir, "format.puls");
      const mainPath = join(scriptsDir, "main.puls");

      writeFileSync(manifestPath, `${JSON.stringify(manifestObj, null, 2)}\n`, "utf8");
      writeFileSync(formatPath, `${formatBlock!.code}\n`, "utf8");
      writeFileSync(mainPath, `${mainBlock!.code}\n`, "utf8");

      // Formatting and linting pass with 0 errors.
      expect(() => formatPulsarScript(formatBlock!.code)).not.toThrow();
      expect(() => formatPulsarScript(mainBlock!.code)).not.toThrow();

      const lintDiags = lintPulsarScript(mainBlock!.code, { filePath: mainPath, manifestPath });
      expect(lintDiags.filter((d) => d.severity === "error")).toEqual([]);

      // Link multi-file bundle and compile with debug metadata.
      const linked = linkModule(mainPath);
      new SemanticAnalyzer().analyze(linked.statements);
      const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
      const bytecodeJson = JSON.stringify(withHeader(chunk, mainBlock!.code, pkg.version));

      // Verify on TypeScript Interpreter with synthetic directory containing subdir + 4 files.
      const mockIo: IOBridge = {
        readFile: () => null,
        writeFile: () => false,
        exists: (p) => p === "/docs",
        listDir: (): Array<FileEntry & { dir: boolean; modified: number }> => [
          { name: "nested", isDir: true, dir: true, size: 99999, modified: 1732406400000 },
          { name: "small.txt", isDir: false, dir: false, size: 120, modified: 1732406400000 },
          { name: "huge.bin", isDir: false, dir: false, size: 4096, modified: 1732406400000 },
          { name: "medium.md", isDir: false, dir: false, size: 1024, modified: 1732406400000 },
          { name: "notes.txt", isDir: false, dir: false, size: 2048, modified: 1732406400000 },
        ],
        stat: () => null,
        deleteFile: () => false,
        mkdir: () => false,
        rename: () => false,
        copy: () => false,
      };
      const interp = new Interpreter({ io: mockIo });
      interp.interpret(linked.statements, linked.sources);
      const tsOut = toHost(interp.callHandler("largestFiles", ["/docs"])) as {
        dir: string;
        count: number;
        files: { name: string; size: number }[];
        summary: string;
      };
      expect(tsOut.count).toBe(3);
      expect(tsOut.files.map((f) => f.name)).toEqual(["huge.bin", "notes.txt", "medium.md"]);
      expect(tsOut.summary).toContain("\n- huge.bin (4 KiB)\n");

      // Verify identical handler execution on Go WASM VM against seeded Mock FS.
      const client = await loadPulsarWasmVM();
      const session = client.createSession(bytecodeJson, {
        mockHost: true,
        seedMockFS: true,
        capabilities: { "fs.read": true },
      });
      try {
        expect(session.handlers).toContain("largestFiles");
        const wasmCall = await session.dispatchHandler("largestFiles", ["/docs"]);
        expect(wasmCall.ok).toBe(true);
        const res = wasmCall.result as {
          dir: string;
          count: number;
          files: { name: string; size: number }[];
          summary: string;
        };
        expect(res.dir).toBe("/docs");
        expect(res.count).toBe(3);
        expect(res.files.map((f) => f.name)).toEqual(["notes.md", "spec.md", "todo.txt"]);
        expect(res.summary).toContain("Top files in /docs:\n- notes.md");
      } finally {
        session.dispose();
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("generated docs portal, site-data, and Script Studio WASM debugger wiring are valid", () => {
    const requiredFiles = [
      "site/docs.html",
      "site/docs.js",
      "site/docs-data.js",
      "site/site-data.js",
      "site/pulsar-runtime.js",
      "site/pulsarvm.wasm",
      "site/pulsarvm.wasm.br",
      "site/pulsarvm.wasm.gz",
      "site/wasm_exec.js",
      "site/index.html",
      "site/app.js",
      "site/styles.css",
    ];
    for (const rel of requiredFiles) {
      expect(statSync(resolve(rel)).size).toBeGreaterThan(0);
    }
    const rawWasmBytes = statSync(resolve("site/pulsarvm.wasm")).size;
    const brWasmBytes = statSync(resolve("site/pulsarvm.wasm.br")).size;
    const gzWasmBytes = statSync(resolve("site/pulsarvm.wasm.gz")).size;
    expect(rawWasmBytes).toBeLessThan(4 * 1024 * 1024);
    expect(brWasmBytes).toBeLessThan(gzWasmBytes);
    expect(gzWasmBytes).toBeLessThan(rawWasmBytes);

    // Syntax check browser JS scripts without executing DOM queries.
    const appJs = readFileSync(resolve("site/app.js"), "utf8");
    const docsJs = readFileSync(resolve("site/docs.js"), "utf8");
    expect(() => new Function(appJs)).not.toThrow();
    expect(() => new Function(docsJs)).not.toThrow();

    // Evaluate generated docs data bundle cleanly in an isolated global object.
    const docsDataCode = readFileSync(resolve("site/docs-data.js"), "utf8");
    const sandbox: Record<string, unknown> = {};
    new Function("globalThis", docsDataCode)(sandbox);
    const payload = sandbox.PULSARSCRIPT_DOCS_DATA as {
      meta: {
        version: string;
        bytecodeVersion: number;
        opcodeCount: number;
        totalFunctions: number;
        coreFunctions: number;
        hostFunctions: number;
        conformanceCount: number;
      };
      functions: unknown[];
      conformanceExamples: { id: string; category: string; code: string; expected: string }[];
      manifestSchema: { required: string[] };
      sdkReference: { bridgeGlobals: unknown[]; cliCommands: unknown[] };
      specMarkdown: string;
      guideMarkdown: string;
      decoratorsGuideMarkdown: string;
      decoratorLibraryExports: { name: string }[];
    };

    expect(payload.meta.version).toBe("1.3.0");
    expect(payload.meta.bytecodeVersion).toBe(4);
    expect(payload.meta.opcodeCount).toBe(53);
    expect(payload.meta.totalFunctions).toBe(100);
    expect(payload.meta.coreFunctions).toBe(80);
    expect(payload.meta.hostFunctions).toBe(20);
    expect(payload.meta.conformanceCount).toBeGreaterThanOrEqual(312);
    expect(payload.functions.length).toBe(100);
    expect(payload.conformanceExamples.length).toBeGreaterThanOrEqual(20);
    expect(payload.conformanceExamples.some((e) => e.category === "decorators")).toBe(true);
    expect(payload.manifestSchema.required).toEqual(["id", "name", "version", "ui", "permissions"]);
    expect(payload.sdkReference.bridgeGlobals.length).toBeGreaterThanOrEqual(4);
    expect(payload.sdkReference.cliCommands.length).toBeGreaterThanOrEqual(5);
    expect(payload.specMarkdown).toContain("PulsarScript");
    expect(payload.guideMarkdown).toContain("largestFiles");
    expect(payload.decoratorsGuideMarkdown).toContain("pulsar:decorators");
    expect(payload.decoratorsGuideMarkdown).toContain("createDecorator");
    expect(payload.decoratorLibraryExports.length).toBe(13);

    const docsHtml = readFileSync(resolve("site/docs.html"), "utf8");
    expect(docsHtml).toContain('href="#docs-main"');
    expect(docsHtml).toContain("docs-global-search");
    expect(docsHtml).toContain("./docs-data.js");
    expect(docsHtml).toContain("./docs.js");
    expect(docsHtml).toContain('id="decorators"');
    expect(docsHtml).toContain("docs-decorators-body");
    expect(docsHtml).toContain("docs-decorators-exports");
    expect(docsHtml.match(/<h1\b/g)?.length).toBe(1);

    const indexHtml = readFileSync(resolve("site/index.html"), "utf8");
    expect(indexHtml).toContain('./docs.html');
    expect(indexHtml).toContain('focusgroup="tablist nomemory"');
    expect(indexHtml).toContain('hidden="until-found"');
    expect(indexHtml).toContain('data-preset="decorators"');
    expect(indexHtml).toContain('data-hero-preset="decorators"');
    expect(indexHtml).toContain("studio-engine-badge");
    expect(indexHtml).toContain("studio-mock-badge");
    expect(indexHtml).toContain("studio-time-bar");
    expect(indexHtml).toContain("debug-breakpoints");
    expect(indexHtml).toContain("debug-paused-badge");
    expect(indexHtml).toContain("studio-gutter");
    expect(indexHtml).toContain("studio-line-count");
    expect(indexHtml).toContain("hero-lines-pill");
    expect(indexHtml).toContain("has-lines");

    const siteDataCode = readFileSync(resolve("site/site-data.js"), "utf8");
    const siteSandbox: Record<string, unknown> = {};
    new Function("globalThis", siteDataCode)(siteSandbox);
    const sitePayload = siteSandbox.PULSARSCRIPT_SITE_DATA as {
      examples: { id: string; output: string }[];
    };
    const decExample = sitePayload.examples.find((e) => e.id === "decorators");
    expect(decExample).toBeDefined();
    expect(decExample!.output).toContain("fib(10): 55");
    expect(decExample!.output).toContain("[rpc:sumAll] 20");
    expect(decExample!.output.match(/\[rpc:/g)?.length).toBe(1);
  });

  test("decorators-guide.md single-file and custom library snippets format, compile, and run identically on TS Interpreter and Go WASM VM", async () => {
    const guide = readFileSync(resolve("docs/decorators-guide.md"), "utf8");
    const blocks = extractMarkdownCodeBlocks(guide).filter((b) => b.lang === "puls");
    expect(blocks.length).toBeGreaterThanOrEqual(5);

    const client = await loadPulsarWasmVM();
    const tmpRoot = mkdtempSync(join(tmpdir(), "pulsar-dec-guide-"));

    try {
      let runnableCount = 0;
      for (let idx = 0; idx < blocks.length; idx++) {
        const code = blocks[idx].code;
        expect(() => formatPulsarScript(code)).not.toThrow();

        // Skip relative import/export library files here; tested together below.
        if (/^\s*export\b/m.test(code) || /^\s*import\b.*"\.\//m.test(code)) {
          continue;
        }
        runnableCount++;

        const filePath = join(tmpRoot, `snippet_${idx}.puls`);
        writeFileSync(filePath, `${code}\n`, "utf8");
        const linked = linkModule(filePath);
        new SemanticAnalyzer().analyze(linked.statements);
        const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
        const bytecodeJson = JSON.stringify(withHeader(chunk, code, pkg.version));

        const interpPrints: string[] = [];
        const origLog = console.log;
        console.log = (...args: unknown[]) => interpPrints.push(args.map(String).join(" "));
        try {
          const interp = new Interpreter({});
          interp.interpret(linked.statements, linked.sources);
        } finally {
          console.log = origLog;
        }

        const wasmRaw = await client.runBytecode(bytecodeJson, { mockHost: true, seedMockFS: true });
        expect(client.version).toBe("1.3.0");
        expect(wasmRaw.ok).toBe(true);
        expect(wasmRaw.prints).toEqual(interpPrints);
      }
      expect(runnableCount).toBeGreaterThanOrEqual(4);

      // Multi-file custom decorator library example (my-decorators.puls + main.puls).
      const libBlock = blocks.find((b) => b.code.includes("export const withAudit"));
      const mainBlock = blocks.find((b) => b.code.includes('import { guardedRpc } from "./my-decorators.puls"'));
      expect(libBlock).toBeDefined();
      expect(mainBlock).toBeDefined();

      const scriptsDir = join(tmpRoot, "scripts");
      mkdirSync(scriptsDir, { recursive: true });
      const libPath = join(scriptsDir, "my-decorators.puls");
      const mainPath = join(scriptsDir, "main.puls");
      writeFileSync(libPath, `${libBlock!.code}\n`, "utf8");
      writeFileSync(mainPath, `${mainBlock!.code}\n`, "utf8");

      const linked = linkModule(mainPath);
      new SemanticAnalyzer().analyze(linked.statements);
      const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: true });
      const bytecodeJson = JSON.stringify(withHeader(chunk, mainBlock!.code, pkg.version));

      const interp = new Interpreter({});
      interp.interpret(linked.statements, linked.sources);
      expect(interp.handlerNames()).toEqual(["greet"]);
      expect(toHost(interp.callHandler("greet", ["Ada"]))).toBe("Hello, Ada!");

      const session = client.createSession(bytecodeJson, { mockHost: true, seedMockFS: true });
      try {
        expect(session.handlers).toEqual(["greet"]);
        const res = await session.dispatchHandler("greet", ["Ada"]);
        expect(res.ok).toBe(true);
        expect(res.result).toBe("Hello, Ada!");
      } finally {
        session.dispose();
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
