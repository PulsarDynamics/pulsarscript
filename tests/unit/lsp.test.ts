import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import pkg from "../../package.json";
import { HOST_FUNCTIONS } from "../../HostApi";
import {
  getCodeActions,
  getCompletions,
  getDefinition,
  getDiagnostics,
  getDocumentSymbols,
  getFormattingEdits,
  getHover,
  getSignatureHelp,
  pathToUri,
} from "../../lsp/analysis";
import { PULSAR_DECORATORS_EXPORTS } from "../../stdlib/decorators";
import { encodeLspMessage, LspMessageReader, type JsonRpcMessage } from "../../lsp/protocol";

const REPO = resolve(import.meta.dir, "..", "..");

describe("LSP protocol & intelligence (DX-03)", () => {
  test("LspMessageReader handles split chunks, UTF-8 byte lengths, and batched frames", () => {
    const m1 = encodeLspMessage({ jsonrpc: "2.0", id: 1, method: "ping", params: { txt: "héllo 🚀" } });
    const m2 = encodeLspMessage({ jsonrpc: "2.0", id: 2, result: { ok: true } });
    const combined = Buffer.concat([m1, m2]);

    const reader = new LspMessageReader();
    const out: JsonRpcMessage[] = [];
    // Feed byte-by-byte / tiny irregular slices.
    for (let i = 0; i < combined.length; i += 7) {
      out.push(...reader.push(combined.subarray(i, i + 7)));
    }
    expect(out).toHaveLength(2);
    expect((out[0] as { params: { txt: string } }).params.txt).toBe("héllo 🚀");
    expect((out[1] as { id: number }).id).toBe(2);
  });

  test("completions include all 100 vm/hostapi.json entries with types and user symbols", () => {
    const src = `function myHelper(x) { return x + 1; }\nconst MY_CONST = 9;\n`;
    const items = getCompletions("file:///app/main.puls", src, { line: 2, character: 0 });
    const labels = new Set(items.map((i) => i.label));
    expect(labels.has("myHelper")).toBe(true);
    expect(labels.has("MY_CONST")).toBe(true);

    for (const fn of HOST_FUNCTIONS) {
      const item = items.find((i) => i.label === fn.name);
      expect(item).toBeDefined();
      expect(item!.detail).toContain(fn.returns);
      expect(item!.documentation?.value).toContain(fn.doc);
    }
    expect(HOST_FUNCTIONS.length).toBe(100);
  });

  test("diagnostics combine syntax, semantic, and manifest capability checks", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-lsp-diag-"));
    try {
      writeFileSync(
        join(dir, "AppManifest.json"),
        JSON.stringify({
          id: "com.example.lsp",
          name: "LSP App",
          version: "1.0.0",
          ui: { entry: "ui/index.html" },
          permissions: { scopes: ["fs.read"] },
        })
      );
      const mainPath = join(dir, "main.puls");
      const src = `var dead = 1;\nfsWrite("a.txt", "hi");\n`;
      const diags = getDiagnostics(pathToUri(mainPath), src);
      expect(diags.some((d) => d.code === "no-unused-vars")).toBe(true);
      expect(diags.some((d) => d.code === "missing-capability" && d.severity === 1)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("hover, signatureHelp, documentSymbols, formatting, and cross-file go-to-definition", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-lsp-def-"));
    try {
      const utilPath = join(dir, "util.puls");
      const mainPath = join(dir, "main.puls");
      writeFileSync(
        utilPath,
        `export const FACTOR = 10;\nexport function scale(n) {\n  return n * FACTOR;\n}\n`
      );
      const mainSrc = `import { scale as mulScale } from "./util.puls";\nfunction run(v) {\n  var localVal = mulScale(v);\n  return fsRead(string(localVal));\n}\nprint(run(3));\n`;
      writeFileSync(mainPath, mainSrc);
      const mainUri = pathToUri(mainPath);
      const utilUri = pathToUri(utilPath);

      // Cross-file definition on imported call `mulScale(v)` (line 2, col ~18)
      const defCross = getDefinition(mainUri, mainSrc, { line: 2, character: 18 });
      expect(defCross).not.toBeNull();
      expect(defCross!.uri).toBe(utilUri);
      expect(defCross!.range.start.line).toBe(1);

      // Cross-file definition on module string `"./util.puls"` (line 0, col 38)
      const defMod = getDefinition(mainUri, mainSrc, { line: 0, character: 38 });
      expect(defMod?.uri).toBe(utilUri);

      // Same-file definition on `localVal` inside `string(localVal)` (line 3, col 25)
      const defLocal = getDefinition(mainUri, mainSrc, { line: 3, character: 25 });
      expect(defLocal?.uri).toBe(mainUri);
      expect(defLocal?.range.start.line).toBe(2);

      // Hover on host function `fsRead` (line 3, col 10)
      const hoverHost = getHover(mainUri, mainSrc, { line: 3, character: 10 });
      expect(hoverHost?.contents.value).toContain("fsRead(path: string): string|nil");
      expect(hoverHost?.contents.value).toContain("fs.read");

      // Hover on imported symbol `mulScale`
      const hoverImport = getHover(mainUri, mainSrc, { line: 2, character: 19 });
      expect(hoverImport?.contents.value).toContain("function scale(n)");

      // SignatureHelp inside `fsRead(`
      const sig = getSignatureHelp(mainUri, 'fsRead("a.txt', { line: 0, character: 12 });
      expect(sig?.signatures[0].label).toContain("fsRead(path: string)");

      // DocumentSymbols
      const syms = getDocumentSymbols(mainSrc);
      expect(syms.map((s) => s.name)).toContain("run");

      // Formatting edits
      const edits = getFormattingEdits("var  x=1+2;\n");
      expect(edits).toHaveLength(1);
      expect(edits[0].newText).toBe("var x = 1 + 2;\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("stdio LSP server handles initialize, didOpen, completion, hover, formatting, and shutdown", async () => {
    const proc = Bun.spawn(["bun", "run", join(REPO, "lsp", "server.ts")], {
      cwd: REPO,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    const reader = new LspMessageReader();
    const received: JsonRpcMessage[] = [];
    const pumpPromise = (async () => {
      const streamReader = proc.stdout.getReader();
      while (true) {
        const { done, value } = await streamReader.read();
        if (done) break;
        if (value) received.push(...reader.push(value));
      }
    })();

    const send = (msg: JsonRpcMessage) => {
      proc.stdin.write(encodeLspMessage(msg));
    };

    const waitFor = async (pred: (m: JsonRpcMessage) => boolean, timeoutMs = 4000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const found = received.find(pred);
        if (found) return found;
        await Bun.sleep(10);
      }
      throw new Error(`Timed out waiting for LSP message. Received: ${JSON.stringify(received)}`);
    };

    const docUri = "file:///tmp/stdio-test.puls";
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { rootUri: null, capabilities: {} } });
    const initResp = await waitFor((m) => "id" in m && m.id === 1);
    expect((initResp as { result: { serverInfo: { name: string; version: string } } }).result.serverInfo.name).toBe("pulsarscript-lsp");
    expect((initResp as { result: { serverInfo: { version: string } } }).result.serverInfo.version).toBe(pkg.version);

    send({ jsonrpc: "2.0", method: "initialized", params: {} });
    send({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: docUri, languageId: "pulsarscript", version: 1, text: "var  x=len(\"hi\");\nprint(x);\n" } },
    });
    const diagNotif = await waitFor((m) => "method" in m && m.method === "textDocument/publishDiagnostics");
    expect((diagNotif as { params: { diagnostics: unknown[] } }).params.diagnostics).toEqual([]);

    send({
      jsonrpc: "2.0",
      id: 2,
      method: "textDocument/completion",
      params: { textDocument: { uri: docUri }, position: { line: 1, character: 0 } },
    });
    const compResp = await waitFor((m) => "id" in m && m.id === 2);
    expect((compResp as { result: { items: unknown[] } }).result.items.length).toBeGreaterThanOrEqual(HOST_FUNCTIONS.length);

    send({
      jsonrpc: "2.0",
      id: 3,
      method: "textDocument/hover",
      params: { textDocument: { uri: docUri }, position: { line: 0, character: 8 } },
    });
    const hoverResp = await waitFor((m) => "id" in m && m.id === 3);
    expect((hoverResp as { result: { contents: { value: string } } }).result.contents.value).toContain("len(value:");

    send({
      jsonrpc: "2.0",
      id: 4,
      method: "textDocument/formatting",
      params: { textDocument: { uri: docUri }, options: { tabSize: 2, insertSpaces: true } },
    });
    const fmtResp = await waitFor((m) => "id" in m && m.id === 4);
    expect((fmtResp as { result: { newText: string }[] }).result[0].newText).toBe('var x = len("hi");\nprint(x);\n');

    send({ jsonrpc: "2.0", id: 5, method: "shutdown" });
    await waitFor((m) => "id" in m && m.id === 5);
    send({ jsonrpc: "2.0", method: "exit" });
    await proc.stdin.end();
    const exitCode = await proc.exited;
    await pumpPromise;
    expect(exitCode).toBe(0);
  });

  test("VS Code extension metadata, snippets, commands, and TextMate grammar are valid for v1.3", () => {
    const extPkg = JSON.parse(readFileSync(join(REPO, "editors", "vscode", "package.json"), "utf8"));
    expect(extPkg.version).toBe(pkg.version);
    expect(extPkg.main).toBe("./dist/extension.js");
    expect(extPkg.contributes.languages[0].extensions).toContain(".puls");
    expect(extPkg.contributes.jsonValidation[0].fileMatch).toBe("AppManifest.json");
    expect(extPkg.contributes.snippets[0].path).toBe("./snippets/pulsarscript.json");
    expect(extPkg.contributes.commands.map((c: { command: string }) => c.command)).toEqual([
      "pulsarscript.restartServer",
      "pulsarscript.showOutput",
    ]);

    const snippets = JSON.parse(
      readFileSync(join(REPO, "editors", "vscode", "snippets", "pulsarscript.json"), "utf8"),
    );
    expect(Object.keys(snippets).length).toBeGreaterThanOrEqual(8);

    const schemaCopy = readFileSync(join(REPO, "editors", "vscode", "schemas", "app-manifest.schema.json"), "utf8");
    const schemaSource = readFileSync(join(REPO, "contracts", "app_manifest.schema.json"), "utf8");
    expect(schemaCopy).toBe(schemaSource);

    const langConfig = JSON.parse(readFileSync(join(REPO, "editors", "vscode", "language-configuration.json"), "utf8"));
    expect(langConfig.comments.lineComment).toBe("//");

    const grammar = JSON.parse(
      readFileSync(join(REPO, "editors", "vscode", "syntaxes", "pulsarscript.tmLanguage.json"), "utf8")
    );
    const builtinsMatch = grammar.repository.builtins.match as string;
    const re = new RegExp(builtinsMatch);
    for (const fn of HOST_FUNCTIONS) {
      expect(re.test(fn.name)).toBe(true);
    }
  });

  test("decorator and pulsar:decorators completions work in @ and import contexts", () => {
    const decItems = getCompletions("file:///app/main.puls", "@", { line: 0, character: 1 });
    const decLabels = new Set(decItems.map((i) => i.label));
    expect(decLabels.has("handler")).toBe(true);
    expect(decLabels.has("on")).toBe(true);
    expect(decLabels.has("deprecated")).toBe(true);
    expect(decLabels.has("memoize")).toBe(true);

    const impItems = getCompletions("file:///app/main.puls", 'import {  } from "pulsar:decorators";', {
      line: 0,
      character: 9,
    });
    expect(impItems.length).toBe(PULSAR_DECORATORS_EXPORTS.length);
    expect(impItems.some((i) => i.label === "createDecorator")).toBe(true);

    const modItems = getCompletions("file:///app/main.puls", 'import { memoize } from "pulsar:', {
      line: 0,
      character: 32,
    });
    expect(modItems.some((i) => i.label === "pulsar:decorators")).toBe(true);
  });

  test("Quick Fix code actions patch AppManifest.json scopes and prefix unused vars", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-lsp-actions-"));
    try {
      const manifestPath = join(dir, "custom.manifest.json");
      writeFileSync(
        manifestPath,
        JSON.stringify(
          {
            id: "com.example.actions",
            name: "Actions App",
            version: "1.0.0",
            ui: { entry: "ui/index.html" },
            permissions: { scopes: ["fs.read"] },
          },
          null,
          2,
        ),
      );
      const scriptPath = join(dir, "main.puls");
      const src = 'var dead = 1;\nkvSet("k", "v");\n';
      const uri = pathToUri(scriptPath);
      const diags = getDiagnostics(uri, src, { manifestPath });
      const capDiag = diags.find((d) => d.code === "missing-capability");
      const unusedDiag = diags.find((d) => d.code === "no-unused-vars");
      expect(capDiag).toBeDefined();
      expect(unusedDiag).toBeDefined();

      const capActions = getCodeActions(uri, src, capDiag!.range, [capDiag!], { manifestPath });
      expect(capActions.length).toBe(1);
      expect(capActions[0].title).toContain("Add 'kv' capability");
      const manifestUri = pathToUri(manifestPath);
      const updatedManifest = JSON.parse(capActions[0].edit!.changes[manifestUri][0].newText);
      expect(updatedManifest.permissions.scopes).toEqual(["fs.read", "kv"]);

      const unusedActions = getCodeActions(uri, src, unusedDiag!.range, [unusedDiag!], { manifestPath });
      expect(unusedActions.length).toBe(1);
      expect(unusedActions[0].title).toContain("Prefix 'dead' with '_'");
      expect(unusedActions[0].edit!.changes[uri][0].newText).toBe("_");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("standalone Node.js LSP bundle runs initialize, diagnostics, completions, codeAction, and shutdown without Bun", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-lsp-node-"));
    try {
      const outDir = join(dir, "dist");
      const built = await Bun.build({
        entrypoints: [join(REPO, "lsp", "server.ts")],
        outdir: outDir,
        naming: "server.[ext]",
        target: "node",
        format: "cjs",
        minify: false,
      });
      expect(built.success).toBe(true);

      const manifestPath = join(dir, "AppManifest.json");
      writeFileSync(
        manifestPath,
        JSON.stringify(
          {
            id: "com.example.nodelsp",
            name: "Node LSP Test",
            version: "1.0.0",
            ui: { entry: "ui/index.html" },
            permissions: { scopes: ["fs.read"] },
          },
          null,
          2,
        ),
      );
      const docPath = join(dir, "main.puls");
      const docUri = pathToUri(docPath);

      const proc = Bun.spawn(["node", join(outDir, "server.js")], {
        cwd: dir,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });

      const reader = new LspMessageReader();
      const received: JsonRpcMessage[] = [];
      const pumpPromise = (async () => {
        const streamReader = proc.stdout.getReader();
        while (true) {
          const { done, value } = await streamReader.read();
          if (done) break;
          if (value) received.push(...reader.push(value));
        }
      })();

      const send = (msg: JsonRpcMessage) => {
        proc.stdin.write(encodeLspMessage(msg));
      };

      const waitFor = async (pred: (m: JsonRpcMessage) => boolean, timeoutMs = 4000) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const found = received.find(pred);
          if (found) return found;
          await Bun.sleep(10);
        }
        throw new Error(`Timed out waiting for Node LSP message. Received: ${JSON.stringify(received)}`);
      };

      send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { rootUri: pathToUri(dir), initializationOptions: { manifestPath }, capabilities: {} },
      });
      const initResp = (await waitFor((m) => "id" in m && m.id === 1)) as {
        result: { serverInfo: { version: string }; capabilities: { codeActionProvider: unknown } };
      };
      expect(initResp.result.serverInfo.version).toBe(pkg.version);
      expect(initResp.result.capabilities.codeActionProvider).toBeDefined();

      send({ jsonrpc: "2.0", method: "initialized", params: {} });
      send({
        jsonrpc: "2.0",
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: docUri,
            languageId: "pulsarscript",
            version: 1,
            text: 'kvSet("k", 1);\n',
          },
        },
      });

      const diagMsg = (await waitFor(
        (m) => "method" in m && m.method === "textDocument/publishDiagnostics",
      )) as { params: { diagnostics: { code?: string; range: unknown; message: string }[] } };
      const capDiag = diagMsg.params.diagnostics.find((d) => d.code === "missing-capability");
      expect(capDiag).toBeDefined();

      send({
        jsonrpc: "2.0",
        id: 2,
        method: "textDocument/codeAction",
        params: {
          textDocument: { uri: docUri },
          range: capDiag!.range,
          context: { diagnostics: diagMsg.params.diagnostics },
        },
      });
      const actionResp = (await waitFor((m) => "id" in m && m.id === 2)) as {
        result: { title: string }[];
      };
      expect(actionResp.result.some((a) => a.title.includes("Add 'kv' capability"))).toBe(true);

      send({ jsonrpc: "2.0", id: 3, method: "shutdown" });
      await waitFor((m) => "id" in m && m.id === 3);
      send({ jsonrpc: "2.0", method: "exit" });
      await proc.stdin.end();
      const exitCode = await proc.exited;
      await pumpPromise;
      expect(exitCode).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
