import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { withHeader } from "../Bytecode";
import { BytecodeCompiler } from "../BytecodeCompiler";
import { linkModule } from "../Linker";
import { SemanticAnalyzer } from "../SemanticAnalyzer";
import pkg from "../package.json";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const seedTS = args.includes("--seed-ts");
const showHelp = args.includes("--help") || args.includes("-h");

if (showHelp) {
  console.log(`PulsarScript 3-Stage Fixed-Point Bootstrap

Usage: bun run scripts/bootstrap.ts [--check] [--seed-ts]

Options:
  --check       Verify Stage 2 == Stage 3 and that vm/pulsarc/pulsarc.bundle.json
                matches without modifying repository files.
  --seed-ts     Seed Stage 0 from the TypeScript compiler instead of the
                committed vm/pulsarc/pulsarc.bundle.json.
  --help, -h    Show this help message.
`);
  process.exit(0);
}

const rootDir = resolve(dirname(import.meta.path), "..");
const vmDir = resolve(rootDir, "vm");
const entryPath = resolve(rootDir, "compiler/main.puls");
const targetBundlePath = resolve(vmDir, "pulsarc/pulsarc.bundle.json");
const exeName = process.platform === "win32" ? "pulsarc.exe" : "pulsarc";

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function describeFirstDiff(a: Buffer, b: Buffer): string {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    if (a[i] !== b[i]) {
      const prefix = a.subarray(0, i).toString("utf8");
      const line = prefix.split("\n").length;
      return `first difference at byte ${i} (line ${line}): lenA=${a.length}, lenB=${b.length}`;
    }
  }
  return `length difference: lenA=${a.length}, lenB=${b.length}`;
}

function runCommand(cmd: string, cmdArgs: string[], cwd: string): void {
  try {
    execFileSync(cmd, cmdArgs, { cwd, stdio: "inherit" });
  } catch (err: any) {
    throw new Error(`Command failed (${cmd} ${cmdArgs.join(" ")}): ${err?.message ?? err}`);
  }
}

const tempDir = mkdtempSync(join(tmpdir(), "pulsar-bootstrap-"));
let seededInitialBundle = false;
let succeeded = false;

try {
  const pulsarcBin = join(tempDir, exeName);
  const stage1Path = join(tempDir, "stage1.json");
  const useTSSeed = seedTS || !existsSync(targetBundlePath);

  let stage1Bytes: Buffer;
  if (useTSSeed) {
    // Stage 0 (TypeScript) -> Stage 1: Compile compiler/main.puls with the TypeScript compiler.
    console.log("Stage 0 (TypeScript) -> Stage 1: Compiling compiler/main.puls with TypeScript compiler...");
    const t0 = performance.now();
    const entrySource = readFileSync(entryPath, "utf8");
    const linked = linkModule(entryPath, { entrySource });
    const analyzer = new SemanticAnalyzer();
    analyzer.analyze(linked.statements);
    for (const w of analyzer.warnings) {
      console.warn(`warning: line ${w.line}: ${w.message}`);
    }
    const chunk = BytecodeCompiler.compile(linked.statements, linked.sources, { debug: false });
    const stage1Text = JSON.stringify(withHeader(chunk, entrySource, pkg.version), null, 2);
    stage1Bytes = Buffer.from(stage1Text, "utf8");
    writeFileSync(stage1Path, stage1Bytes);
    console.log(
      `  Stage 1: ${stage1Bytes.length} bytes, sha256=${sha256(stage1Bytes)} (${(performance.now() - t0).toFixed(0)}ms)`,
    );

    if (!existsSync(targetBundlePath)) {
      if (checkOnly) {
        throw new Error(`${targetBundlePath} does not exist; run 'bun run scripts/bootstrap.ts' first.`);
      }
      writeFileSync(targetBundlePath, stage1Bytes);
      seededInitialBundle = true;
    }

    console.log("Building Go pulsarc binary...");
    runCommand("go", ["build", "-o", pulsarcBin, "./cmd/pulsarc"], vmDir);
  } else {
    // Default self-hosted bootstrap: Stage 0 is the committed vm/pulsarc/pulsarc.bundle.json.
    console.log("Building Go pulsarc binary (embedding committed Stage 0 bundle)...");
    runCommand("go", ["build", "-o", pulsarcBin, "./cmd/pulsarc"], vmDir);

    console.log("Stage 0 (pulsarc) -> Stage 1: Self-compiling compiler/main.puls using committed bundle...");
    const t0 = performance.now();
    runCommand(pulsarcBin, ["-s", entryPath, stage1Path], rootDir);
    stage1Bytes = readFileSync(stage1Path);
    console.log(
      `  Stage 1: ${stage1Bytes.length} bytes, sha256=${sha256(stage1Bytes)} (${(performance.now() - t0).toFixed(0)}ms)`,
    );
  }

  // Stage 1 -> Stage 2: Compile compiler/main.puls using Stage 1 bundle on Go VM.
  const stage2Path = join(tempDir, "stage2.json");
  console.log("Stage 1 -> Stage 2: Self-compiling compiler/main.puls using Stage 1...");
  const t1 = performance.now();
  runCommand(pulsarcBin, ["--bundle", stage1Path, "-s", entryPath, stage2Path], rootDir);
  const stage2Bytes = readFileSync(stage2Path);
  console.log(
    `  Stage 2: ${stage2Bytes.length} bytes, sha256=${sha256(stage2Bytes)} (${(performance.now() - t1).toFixed(0)}ms)`,
  );

  // Stage 2 -> Stage 3: Compile compiler/main.puls using Stage 2 bundle on Go VM.
  const stage3Path = join(tempDir, "stage3.json");
  console.log("Stage 2 -> Stage 3: Self-compiling compiler/main.puls using Stage 2...");
  const t2 = performance.now();
  runCommand(pulsarcBin, ["--bundle", stage2Path, "-s", entryPath, stage3Path], rootDir);
  const stage3Bytes = readFileSync(stage3Path);
  console.log(
    `  Stage 3: ${stage3Bytes.length} bytes, sha256=${sha256(stage3Bytes)} (${(performance.now() - t2).toFixed(0)}ms)`,
  );

  const stage1Eq2 = stage1Bytes.equals(stage2Bytes);
  const stage2Eq3 = stage2Bytes.equals(stage3Bytes);
  console.log(`\nBootstrap Comparison:`);
  console.log(`  Stage 0 seed: ${useTSSeed ? "TypeScript" : "committed pulsarc.bundle.json"}`);
  console.log(`  Stage 1 == Stage 2: ${stage1Eq2 ? "YES" : "NO"}`);
  console.log(`  Stage 2 == Stage 3: ${stage2Eq3 ? "YES (fixed point reached!)" : "NO"}`);

  if (!stage2Eq3) {
    throw new Error(`Fixed-point check failed (Stage 2 != Stage 3): ${describeFirstDiff(stage2Bytes, stage3Bytes)}`);
  }

  if (checkOnly) {
    const committedBytes = readFileSync(targetBundlePath);
    if (!committedBytes.equals(stage2Bytes)) {
      throw new Error(
        `vm/pulsarc/pulsarc.bundle.json is out of date (${describeFirstDiff(committedBytes, stage2Bytes)}); run 'bun run scripts/bootstrap.ts'.`,
      );
    }
    console.log("✓ Committed vm/pulsarc/pulsarc.bundle.json matches Stage 2 fixed point byte-for-byte.");
    succeeded = true;
  } else {
    writeFileSync(targetBundlePath, stage2Bytes);
    seededInitialBundle = false;
    console.log(`\nWrote Stage 2 bundle to ${targetBundlePath}`);

    // Rebuild pulsarc with the embedded Stage 2 bundle and verify without --bundle.
    console.log("Rebuilding embedded pulsarc and verifying Stage 4 == Stage 2...");
    runCommand("go", ["build", "-o", pulsarcBin, "./cmd/pulsarc"], vmDir);
    const stage4Path = join(tempDir, "stage4.json");
    runCommand(pulsarcBin, ["-s", entryPath, stage4Path], rootDir);
    const stage4Bytes = readFileSync(stage4Path);
    if (!stage4Bytes.equals(stage2Bytes)) {
      throw new Error(`Embedded pulsarc verification failed (Stage 4 != Stage 2): ${describeFirstDiff(stage4Bytes, stage2Bytes)}`);
    }
    console.log(`  Stage 4: ${stage4Bytes.length} bytes, sha256=${sha256(stage4Bytes)}`);
    console.log("✓ Embedded Stage 2 pulsarc verified byte-for-byte (Stage 2 == Stage 3 == Stage 4)!");
    succeeded = true;
  }
} finally {
  if (!succeeded && seededInitialBundle && existsSync(targetBundlePath)) {
    rmSync(targetBundlePath, { force: true });
  }
  rmSync(tempDir, { recursive: true, force: true });
}
