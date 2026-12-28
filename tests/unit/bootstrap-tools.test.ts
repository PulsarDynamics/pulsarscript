import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { formatPulsarScript } from "../../tools/formatter";
import { lintPulsarScript } from "../../tools/linter";
import { validateManifest } from "../../tools/manifest-validator";
import { encodeLspMessage, LspMessageReader, type JsonRpcMessage } from "../../lsp/protocol";
import pkg from "../../package.json";

const REPO = resolve(import.meta.dir, "..", "..");
const VM_DIR = join(REPO, "vm");

let cachedBinDir: string | null = null;
let cachedPulsarc: string | null = null;

function getPulsarcBin(): string {
  if (cachedPulsarc) return cachedPulsarc;
  cachedBinDir = mkdtempSync(join(tmpdir(), "pulsar-tools-parity-"));
  const exe = process.platform === "win32" ? "pulsarc.exe" : "pulsarc";
  const bin = join(cachedBinDir, exe);
  execFileSync("go", ["build", "-o", bin, "./cmd/pulsarc"], { cwd: VM_DIR, stdio: "inherit" });
  cachedPulsarc = bin;
  return bin;
}

function collectPulsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectPulsFiles(full));
    else if (name.endsWith(".puls")) out.push(full);
  }
  return out.sort();
}

describe("Go pulsarc toolchain parity with Bun/TS", () => {
  test("all tools/*.puls files format cleanly and pass linter with zero diagnostics", () => {
    const files = collectPulsFiles(join(REPO, "tools"));
    expect(files.length).toBe(4);
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      expect(formatPulsarScript(src)).toBe(src);
      expect(lintPulsarScript(src, { filePath: file })).toEqual([]);
    }
  });

  test("pulsarc fmt matches formatPulsarScript byte-for-byte across compiler, tools, and conformance subset", () => {
    const bin = getPulsarcBin();
    const samples = [
      ...collectPulsFiles(join(REPO, "compiler")),
      ...collectPulsFiles(join(REPO, "tools")),
      ...collectPulsFiles(join(REPO, "tests", "conformance")).slice(0, 40),
    ];
    for (const file of samples) {
      const src = readFileSync(file, "utf8");
      let expected: string;
      try {
        expected = formatPulsarScript(src);
      } catch {
        continue;
      }
      const res = Bun.spawnSync([bin, "fmt", "--stdin"], {
        cwd: REPO,
        stdin: Buffer.from(src, "utf8"),
      });
      if (res.exitCode !== 0) {
        throw new Error(`pulsarc fmt failed on ${file}: ${res.stderr.toString()}`);
      }
      expect(res.stdout.toString("utf8")).toBe(expected);
    }
  }, 60_000);

  test("pulsarc lint --json matches lintPulsarScript across all lint fixtures and pulsar-vault", () => {
    const bin = getPulsarcBin();
    const fixtures = [
      "tests/fixtures/lint/unused-pass.puls",
      "tests/fixtures/lint/unused-fail.puls",
      "tests/fixtures/lint/shadow-pass.puls",
      "tests/fixtures/lint/shadow-fail.puls",
      "tests/fixtures/lint/unknown-host-pass.puls",
      "tests/fixtures/lint/unknown-host-fail.puls",
      "tests/fixtures/lint/capability-pass/main.puls",
      "tests/fixtures/lint/capability-fail/main.puls",
      "examples/apps/pulsar-vault/scripts/main.puls",
    ];

    for (const rel of fixtures) {
      const full = join(REPO, rel);
      const src = readFileSync(full, "utf8");
      const tsDiags = lintPulsarScript(src, { filePath: full });
      const tsErrors = tsDiags.filter((d) => d.severity === "error").length;

      const res = Bun.spawnSync([bin, "lint", "--json", full], { cwd: REPO });
      expect(res.exitCode).toBe(tsErrors > 0 ? 1 : 0);
      const goJson = JSON.parse(res.stdout.toString("utf8"));
      expect(goJson.errors).toBe(tsErrors);
      expect(goJson.warnings).toBe(tsDiags.length - tsErrors);
      expect(goJson.diagnostics).toEqual(tsDiags);
    }
  }, 30_000);

  test("pulsarc validate-manifest matches validateManifest across all manifest fixtures", () => {
    const bin = getPulsarcBin();
    const fixtureDir = join(REPO, "contracts", "fixtures", "manifest");
    const files = readdirSync(fixtureDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(files.length).toBeGreaterThan(0);

    for (const f of files) {
      const full = join(fixtureDir, f);
      const parsed = JSON.parse(readFileSync(full, "utf8"));
      const tsRes = validateManifest(parsed);
      const res = Bun.spawnSync([bin, "validate-manifest", "--json", full], { cwd: REPO });
      expect(res.exitCode).toBe(tsRes.valid ? 0 : 1);
      const goRes = JSON.parse(res.stdout.toString("utf8"));
      expect(goRes.valid).toBe(tsRes.valid);
      expect(goRes.errors).toEqual(tsRes.errors);
    }
  }, 30_000);

  test("pulsarc lsp subprocess handles initialize, diagnostics, completion, hover, formatting, shutdown", async () => {
    const bin = getPulsarcBin();
    const proc = Bun.spawn([bin, "lsp"], {
      cwd: REPO,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    const reader = new LspMessageReader();
    const received: JsonRpcMessage[] = [];
    const pump = (async () => {
      const sr = proc.stdout.getReader();
      while (true) {
        const { done, value } = await sr.read();
        if (done) break;
        if (value) received.push(...reader.push(value));
      }
    })();

    const send = (msg: JsonRpcMessage) => proc.stdin.write(encodeLspMessage(msg));
    const waitFor = async (pred: (m: JsonRpcMessage) => boolean, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = received.find(pred);
        if (hit) return hit;
        await Bun.sleep(10);
      }
      throw new Error(`Timed out waiting for LSP message: ${JSON.stringify(received)}`);
    };

    const docUri = "file:///tmp/pulsarc-lsp-test.puls";
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { rootUri: null, capabilities: {} } });
    const initResp = (await waitFor((m) => "id" in m && m.id === 1)) as {
      result: { serverInfo: { name: string; version: string } };
    };
    expect(initResp.result.serverInfo.name).toBe("pulsarscript-lsp");
    expect(initResp.result.serverInfo.version).toBe(pkg.version);

    send({ jsonrpc: "2.0", method: "initialized", params: {} });
    send({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: {
        textDocument: {
          uri: docUri,
          languageId: "pulsarscript",
          version: 1,
          text: 'var  x=len("hi");\nprint(x);\n',
        },
      },
    });
    const diagNotif = (await waitFor((m) => "method" in m && m.method === "textDocument/publishDiagnostics")) as {
      params: { diagnostics: unknown[] };
    };
    expect(diagNotif.params.diagnostics).toEqual([]);

    send({
      jsonrpc: "2.0",
      id: 2,
      method: "textDocument/formatting",
      params: { textDocument: { uri: docUri } },
    });
    const fmtResp = (await waitFor((m) => "id" in m && m.id === 2)) as {
      result: { newText: string }[];
    };
    expect(fmtResp.result[0].newText).toBe('var x = len("hi");\nprint(x);\n');

    send({ jsonrpc: "2.0", id: 3, method: "shutdown" });
    await waitFor((m) => "id" in m && m.id === 3);
    send({ jsonrpc: "2.0", method: "exit" });
    await proc.stdin.end();
    expect(await proc.exited).toBe(0);
    await pump;
  }, 30_000);

  test("pulsarc repl runs examples/test-repl.puls cleanly", () => {
    const bin = getPulsarcBin();
    const input = readFileSync(join(REPO, "examples", "test-repl.puls"), "utf8");
    const res = Bun.spawnSync([bin, "repl"], {
      cwd: REPO,
      stdin: Buffer.from(input, "utf8"),
    });
    expect(res.exitCode).toBe(0);
    const out = res.stdout.toString("utf8");
    expect(out).toContain("10\n");
    expect(out).toContain("Hello from REPL test!");
    expect(out).toContain("42\n");
    expect(out).toContain("Result: 20");
    if (cachedBinDir) {
      rmSync(cachedBinDir, { recursive: true, force: true });
      cachedBinDir = null;
      cachedPulsarc = null;
    }
  }, 30_000);
});
