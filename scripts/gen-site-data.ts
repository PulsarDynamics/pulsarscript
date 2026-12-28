// Generates site/site-data.js, site/docs-data.js, site/schemas/*.json, site/docs/*.md,
// site/llms*.txt, site/robots.txt, site/sitemap.xml, and pre-rendered HTML blocks.
// Run: bun run gen:site
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { HOST_FUNCTIONS, type HostFunction } from "../HostApi";
import { Lexer } from "../Lexer";
import { Parser } from "../Parser";
import { SemanticAnalyzer } from "../SemanticAnalyzer";
import { BytecodeCompiler } from "../BytecodeCompiler";
import { BYTECODE_FORMAT, BYTECODE_VERSION, Opcode, withHeader, type BytecodeFile } from "../Bytecode";
import { linkModule } from "../Linker";
import { ImportStmt } from "../classes/ImportStmt";
import { ExportStmt } from "../classes/ExportStmt";
import { PULSAR_DECORATORS_EXPORTS, isVirtualModule } from "../stdlib/decorators";
import { Interpreter, type EventBridge } from "../Interpreter";
import type { IOBridge } from "../interfaces/IO";
import { stringify } from "../Values";
import pkg from "../package.json";

interface ShowcaseSpec {
  id: string;
  label: string;
  title: string;
  summary: string;
  filePath?: string;
  multiFile?: boolean;
  code?: string;
  runCustom?: (interp: Interpreter, capturedPrints: string[], emittedEvents: unknown[]) => string[];
}

export interface SiteFunctionEntry {
  name: string;
  signature: string;
  provider: "core" | "host";
  capability: string | null;
  category: string;
  params: {
    name: string;
    type: string;
    optional: boolean;
    variadic: boolean;
  }[];
  returns: string;
  doc: string;
}

export interface SiteExampleEntry {
  id: string;
  label: string;
  title: string;
  summary: string;
  multiFile: boolean;
  source: string;
  disassembly: string;
  output: string;
  stats: {
    version: number;
    compiler: string;
    opcodes: number;
    constants: number;
    functions: number;
    sources: string[];
    sourceHashShort: string;
  };
}

const CAPABILITY_CATEGORIES: Record<string, string> = {
  "fs.read": "Filesystem Read",
  "fs.write": "Filesystem Write",
  kv: "Key-Value Store",
  events: "Host Events",
  window: "Window Messaging",
  ipc: "PulsarOS IPC",
};

const CORE_CATEGORIES: Record<string, string> = {
  typeOf: "Types & Coercion",
  string: "Types & Coercion",
  number: "Types & Coercion",
  concat: "Types & Coercion",
  len: "Types & Coercion",
  parseInt: "Types & Coercion",
  parseFloat: "Types & Coercion",
  toNumberOr: "Types & Coercion",
  abs: "Math",
  floor: "Math",
  ceil: "Math",
  round: "Math",
  sqrt: "Math",
  pow: "Math",
  min: "Math",
  max: "Math",
  clamp: "Math",
  isInteger: "Math",
  isFinite: "Math",
  sin: "Math",
  cos: "Math",
  tan: "Math",
  atan2: "Math",
  log: "Math",
  log10: "Math",
  exp: "Math",
  mathPi: "Math",
  mathE: "Math",
  toUpper: "Strings",
  toLower: "Strings",
  trim: "Strings",
  indexOf: "Strings",
  lastIndexOf: "Strings",
  split: "Strings",
  replace: "Strings",
  startsWith: "Strings",
  endsWith: "Strings",
  repeat: "Strings",
  padStart: "Strings",
  padEnd: "Strings",
  charCodeAt: "Strings",
  fromCharCode: "Strings",
  substr: "Strings",
  arrayLen: "Arrays",
  arrayPush: "Arrays",
  arrayPop: "Arrays",
  arraySlice: "Arrays",
  arrayConcat: "Arrays",
  arrayIndexOf: "Arrays",
  arrayJoin: "Arrays",
  arrayIncludes: "Arrays",
  arrayMap: "Arrays",
  arrayFilter: "Arrays",
  arrayReduce: "Arrays",
  arrayFind: "Arrays",
  arraySort: "Arrays",
  objKeys: "Objects",
  objValues: "Objects",
  objHas: "Objects",
  objGet: "Objects",
  objSet: "Objects",
  objDelete: "Objects",
  objEntries: "Objects",
  objMerge: "Objects",
  jsonParse: "JSON & Time",
  jsonStringify: "JSON & Time",
  clock: "JSON & Time",
  dateFormat: "JSON & Time",
  dateParse: "JSON & Time",
  random: "Random",
  randomInt: "Random",
  randomSeed: "Random",
  registerHandler: "Events & Runtime",
  on: "Events & Runtime",
  emit: "Events & Runtime",
  sleep: "Events & Runtime",
  yield: "Events & Runtime",
  callApply: "Events & Runtime",
  applyDecorator: "Events & Runtime",
  assert: "Events & Runtime",
};

function categorize(fn: HostFunction): string {
  if (fn.provider === "host") {
    return CAPABILITY_CATEGORIES[fn.capability ?? ""] ?? "Host API";
  }
  const cat = CORE_CATEGORIES[fn.name];
  if (!cat) {
    throw new Error(`Uncategorized core function in scripts/gen-site-data.ts: ${fn.name}`);
  }
  return cat;
}

function formatSignature(fn: HostFunction): string {
  const params = fn.params
    .map((p) => (p.variadic ? `...${p.name}` : p.optional ? `${p.name}?` : p.name))
    .join(", ");
  return `${fn.name}(${params})`;
}

// Operand counts matching vm/hostapi.go opcodeInfo
const ONE_OPERAND_OPCODES = new Set<number>([
  Opcode.CONST,
  Opcode.DEFINE_GLOBAL,
  Opcode.GET_GLOBAL,
  Opcode.SET_GLOBAL,
  Opcode.GET_LOCAL,
  Opcode.SET_LOCAL,
  Opcode.JUMP,
  Opcode.JUMP_IF_FALSE,
  Opcode.ENTER_BLOCK,
  Opcode.EXIT_BLOCK,
  Opcode.TRY_PUSH,
  Opcode.NEW_ARRAY,
  Opcode.NEW_OBJECT,
  Opcode.INDEX_GET,
  Opcode.INDEX_SET,
  Opcode.FUNC,
  Opcode.CALL_VALUE,
  Opcode.CLOSURE,
  Opcode.GET_UPVALUE,
  Opcode.SET_UPVALUE,
  Opcode.CLOSE_UPVALUE,
]);

const TWO_OPERAND_OPCODES = new Set<number>([Opcode.CALL, Opcode.HOST_CALL]);

function previewConst(v: unknown): string {
  if (v === null) return "nil";
  if (typeof v === "string") {
    const clean = JSON.stringify(v);
    return clean.length > 28 ? `${clean.slice(0, 25)}..."` : clean;
  }
  return String(v);
}

function disassemble(bundle: BytecodeFile, maxLines = 42): string {
  const code = bundle.code;
  const lineMap = bundle.lineMap ?? [];
  const fnByAddr = new Map<number, string>();
  for (const fn of bundle.functions ?? []) {
    fnByAddr.set(fn.address, `${fn.name || "<anon>"} (arity=${fn.arity}, locals=${fn.locals})`);
  }

  const lines: string[] = [];
  for (let ip = 0; ip < code.length; ) {
    if (fnByAddr.has(ip)) {
      lines.push(`; fn ${fnByAddr.get(ip)} @ ${String(ip).padStart(4, "0")}`);
    }
    const op = code[ip];
    const name = Opcode[op] ?? `OP_${op}`;
    const lineNo = lineMap[ip] ? `  ; line ${lineMap[ip]}` : "";
    const addr = String(ip).padStart(4, "0");

    if (TWO_OPERAND_OPCODES.has(op)) {
      const op1 = code[ip + 1];
      const op2 = code[ip + 2];
      let note = "";
      if (op === Opcode.HOST_CALL) {
        note = ` (${previewConst(bundle.constants[op1])}, argc=${op2})`;
      } else if (op === Opcode.CALL) {
        note = ` (addr=${op1}, argc=${op2})`;
      }
      lines.push(`  ${addr}: ${name.padEnd(15)} ${op1} ${op2}${note}${lineNo}`);
      ip += 3;
    } else if (ONE_OPERAND_OPCODES.has(op)) {
      const op1 = code[ip + 1];
      let note = "";
      if (
        op === Opcode.CONST ||
        op === Opcode.DEFINE_GLOBAL ||
        op === Opcode.GET_GLOBAL ||
        op === Opcode.SET_GLOBAL
      ) {
        note = ` (${previewConst(bundle.constants[op1])})`;
      } else if (op === Opcode.CLOSURE || op === Opcode.FUNC) {
        const target = fnByAddr.get(op1);
        if (target) note = ` (${target})`;
      }
      lines.push(`  ${addr}: ${name.padEnd(15)} ${op1}${note}${lineNo}`);
      ip += 2;
    } else {
      lines.push(`  ${addr}: ${name}${lineNo}`);
      ip += 1;
    }

    if (lines.length >= maxLines && ip < code.length) {
      lines.push(`  ... (${code.length - ip} more bytecode words in module)`);
      break;
    }
  }
  return lines.join("\n");
}

function captureInterpreterOutput(fn: () => void): string[] {
  const captured: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    captured.push(args.map((a) => String(a)).join(" "));
  };
  try {
    fn();
  } finally {
    console.log = origLog;
  }
  return captured;
}

const SHOWCASE_SPECS: ShowcaseSpec[] = [
  {
    id: "closures",
    label: "Closures",
    title: "Closures & Upvalues",
    summary:
      "First-class functions capture enclosing locals as Lua-style shared upvalues compiled to OP_CLOSURE, OP_GET_UPVALUE, OP_SET_UPVALUE, and OP_CLOSE_UPVALUE.",
    code: `function makeCounter(start, step) {
  var value = start;
  return function() {
    var current = value;
    value += step;
    return current;
  };
}

var nextId = makeCounter(100, 10);
var ids = arrayMap([0, 0, 0], function(_) {
  return nextId();
});

print("ids: " + jsonStringify(ids));
print("type: " + typeOf(nextId) + " -> " + string(nextId));`,
  },
  {
    id: "decorators",
    label: "Decorators",
    title: "Function Decorators & Custom Libraries",
    summary:
      "Built-in @handler/@on/@deprecated, the \"pulsar:decorators\" stdlib, and pure PulsarScript decorator libraries using ...args and callApply.",
    code: `import { memoize, createDecorator, compose } from "pulsar:decorators";

const withTag = createDecorator(function(...opts) {
  var tag = len(opts) >= 1 && opts[0] != nil ? opts[0] : "app";
  return function(fn, ctx) {
    return function(...args) {
      return \`[\${tag}:\${ctx.name}] \` + string(callApply(fn, args));
    };
  };
});

function doubleResult(fn) {
  return function(...args) {
    return callApply(fn, args) * 2;
  };
}

@memoize(16)
function fib(n) {
  return n <= 2 ? 1 : fib(n - 1) + fib(n - 2);
}

@handler("calc.score")
@compose(withTag("rpc"), doubleResult)
function sumAll(...nums) {
  return arrayReduce(nums, function(acc, x) { return acc + x; }, 0);
}

print("fib(10): " + string(fib(10)));
print(sumAll(2, 3, 5));`,
    runCustom: (interp, printed) => [
      ...printed,
      `handlers: ${interp.handlerNames().join(", ")}`,
    ],
  },
  {
    id: "cow",
    label: "CoW Values",
    title: "Copy-on-Write Value Semantics (D15)",
    summary:
      "Every assignment copies by value semantics, while Copy-on-Write structural sharing makes 20,000 array appends and 10,000 object key writes run in milliseconds.",
    code: `var base = { tags: ["rpc", "sandbox"], count: 1 };
var snapshot = base; // Independent snapshot under D15

// Nested index assignment compiles cleanly in v1.2
base.tags[len(base.tags)] = "cow";
base.count = 42;
base.removed = true;
base = objDelete(base, "removed");

print("snapshot: " + jsonStringify(snapshot));
print("updated:  " + jsonStringify(base));`,
  },
  {
    id: "strings",
    label: "Templates & Sort",
    title: "Escapes, Templates & String Ordering",
    summary:
      "Full Unicode escapes (\\u{...}), nested template literals, and lexicographic code-point ordering (<, <=, >, >=) work out of the box.",
    code: `var files = ["zeta.puls", "alpha.puls", "beta.puls"];
var ordered = arraySort(files);

var lines = arrayMap(ordered, function(name) {
  var badge = name < "gamma" ? "core" : "tail";
  return \`\u{2022} \${padEnd(name, 11)} [\${badge}]\`;
});

print(arrayJoin(lines, "\\n"));
print("alpha < beta? " + string("alpha" < "beta"));`,
  },
  {
    id: "syntax",
    label: "JSON & Dates",
    title: "JSON, Dates & Pragmatic Syntax",
    summary:
      "Block comments /* ... */, ternary ?:, hex 0x..., scientific 1e3, canonical sorted-key JSON, and UTC date helpers share strict Go VM parity.",
    code: `/* Parse, annotate, and format deterministically */
var hexPort = 0x1055;
var budgetMs = 1.5e3;
var payload = jsonParse("{\\"z\\":true,\\"a\\":42}");

var mode = budgetMs <= 1500 ? "rpc" : "service";
var ts = dateParse("2026-11-23T20:00:00Z");
var out = objMerge(payload, {
  mode: mode,
  port: hexPort,
  day: dateFormat(ts, "YYYY-MM-DD")
});

print(jsonStringify(out));`,
  },
  {
    id: "events",
    label: "Capabilities",
    title: "Capability-Gated Host Calls (fs + kv + events)",
    summary:
      "Every host call is typed in hostapi.json and checked at runtime against granted manifest capabilities. Try toggling fs.read or kv off above!",
    code: `// Read sandboxed files & state via capability gates
var files = fsList("/docs");
var names = arrayMap(files, function(e) { return e.name; });
var sorted = arraySort(names);

kvSet("lastDir", "/docs");
emitEvent({ action: "listed", count: len(sorted) });

print("docs: " + jsonStringify(sorted));
print("kv.theme: " + string(kvGet("theme")));`,
    runCustom: (interp, printed, emittedEvents) => [
      ...printed,
      ...emittedEvents.map((e) => `emitted: ${JSON.stringify(e)}`),
    ],
  },
  {
    id: "cage",
    label: "Memory Cage",
    title: "Uncatchable Step & Memory Budgets",
    summary:
      "Runaway loops and allocation bombs hit MemoryLimitError or BudgetError cleanly—and try/catch can never intercept or outlive a budget violation.",
    code: `// Even try/catch cannot escape a hard budget cap
try {
  var blob = "pulsar-";
  for (var i = 0; i < 40; i += 1) {
    blob = blob + blob;
  }
  print("unexpected length: " + string(len(blob)));
} catch (err) {
  print("caught in script: " + err.message);
}`,
  },
  {
    id: "modules",
    label: "Modules & RPC",
    title: "Linked Modules & File Manager RPC",
    summary:
      "import/export modules link at build time into a single portable Bytecode v4 bundle with unified source maps across files (examples/file-manager-reference.puls).",
    filePath: "examples/file-manager-reference.puls",
    multiFile: true,
    runCustom: (interp, _prints, _emitted) => {
      const sorted = interp.callHandler("listSorted", ["/docs", "name", true]);
      const plan = interp.callHandler("planRename", ["/docs", ".txt", ".md", "v2_"]);
      const page1 = interp.callHandler("applyRenamePage", [plan, 0, 2]);
      return [
        `handlers: listSorted, planRename, applyRenamePage`,
        `listSorted(3 entries) -> ${stringify(sorted)}`,
        `applyRenamePage(cursor=0, size=2) -> ${stringify(page1)}`,
      ];
    },
  },
];

function createMockIOBridge(): IOBridge {
  const sampleEntries = [
    { name: "notes.md", isDir: false, size: 1420 },
    { name: "spec.md", isDir: false, size: 512 },
    { name: "todo.txt", isDir: false, size: 256 },
    { name: "assets", isDir: true, size: 0 },
  ];
  const kv = new Map<string, unknown>([["theme", "pulsar-dark"]]);
  return {
    readFile: () => null,
    writeFile: () => true,
    listDir: () => sampleEntries,
    rename: () => true,
    kvGet: (k) => (kv.has(k) ? kv.get(k) : null),
    kvSet: (k, v) => {
      kv.set(k, v);
      return true;
    },
  };
}

function buildExamples(): SiteExampleEntry[] {
  const results: SiteExampleEntry[] = [];

  for (const spec of SHOWCASE_SPECS) {
    let sourceText = spec.code ?? "";
    let stmts;
    let sources: string[] = ["main.puls"];

    if (spec.filePath) {
      const abs = resolve(spec.filePath);
      sourceText = readFileSync(abs, "utf8");
      const linked = linkModule(abs, { entrySource: sourceText });
      stmts = linked.statements;
      sources = linked.sources;
    } else {
      const tokens = new Lexer(sourceText).scanTokens();
      stmts = new Parser(tokens).parse();
      const hasNonVirtualModule = stmts.some(
        (s) => s instanceof ExportStmt || (s instanceof ImportStmt && !isVirtualModule(String(s.source.literal ?? ""))),
      );
      if (hasNonVirtualModule) {
        throw new Error(`Unexpected non-virtual module statement in inline example ${spec.id}`);
      }
      if (stmts.some((s) => s instanceof ImportStmt)) {
        const linked = linkModule(resolve("sandbox.puls"), { entrySource: sourceText });
        stmts = linked.statements;
        sources = linked.sources;
      }
    }

    const analyzer = new SemanticAnalyzer();
    analyzer.analyze(stmts);
    const chunk = BytecodeCompiler.compile(stmts, sources);
    const bundle = withHeader(chunk, sourceText, pkg.version);

    const emittedEvents: unknown[] = [];
    const eventBridge: EventBridge = {
      emit: (payload) => {
        emittedEvents.push(payload);
        return null;
      },
      poll: () => null,
    };

    const interp = new Interpreter({
      io: createMockIOBridge(),
      events: eventBridge,
      limits:
        spec.id === "cage"
          ? { maxSteps: 50_000, timeoutMs: 500, maxStringBytes: 256 * 1024, maxMemoryBytes: 2 * 1024 * 1024 }
          : undefined,
    });

    let cageError = "";
    const printed = captureInterpreterOutput(() => {
      try {
        interp.interpret(stmts, sources);
      } catch (err) {
        if (spec.id === "cage" && err instanceof Error) {
          cageError = `[uncatchable ${err.name}] ${err.message}`;
        } else {
          throw err;
        }
      }
    });

    const outputLines = spec.runCustom ? spec.runCustom(interp, printed, emittedEvents) : printed;
    if (cageError) outputLines.push(cageError);

    results.push({
      id: spec.id,
      label: spec.label,
      title: spec.title,
      summary: spec.summary,
      multiFile: Boolean(spec.multiFile),
      source: sourceText.trimEnd(),
      disassembly: disassemble(bundle),
      output: outputLines.join("\n"),
      stats: {
        version: bundle.version,
        compiler: bundle.compiler,
        opcodes: bundle.code.length,
        constants: bundle.constants.length,
        functions: (bundle.functions ?? []).length,
        sources,
        sourceHashShort: bundle.sourceHash.replace("sha256:", "").slice(0, 12),
      },
    });
  }

  return results;
}

function buildFunctions(): SiteFunctionEntry[] {
  return HOST_FUNCTIONS.map((fn) => ({
    name: fn.name,
    signature: formatSignature(fn),
    provider: fn.provider,
    capability: fn.capability ?? null,
    category: categorize(fn),
    params: fn.params.map((p) => ({
      name: p.name,
      type: p.type,
      optional: Boolean(p.optional),
      variadic: Boolean(p.variadic),
    })),
    returns: fn.returns,
    doc: fn.doc,
  }));
}

function countConformanceCases(dir: string): number {
  let count = 0;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (name.startsWith(".")) continue;
    if (statSync(full).isDirectory()) {
      count += countConformanceCases(full);
    } else if (name.endsWith(".expected")) {
      count++;
    }
  }
  return count;
}

interface DocsConformanceExample {
  id: string;
  category: string;
  title: string;
  path: string;
  code: string;
  expected: string;
  runnable: boolean;
}

const DOCS_EXAMPLE_CATEGORIES = [
  "basics",
  "closures",
  "decorators",
  "functions",
  "arrays",
  "objects",
  "strings",
  "stdlib",
  "templates",
  "control",
  "loops",
  "events",
  "operators",
];

function hasNonBrowserModuleSyntax(code: string): boolean {
  if (/^\s*export\b/m.test(code)) return true;
  const importLines = code.match(/^\s*import\b.*$/gm) ?? [];
  for (const line of importLines) {
    if (!/\bfrom\s*"pulsar:decorators"\s*;?/.test(line)) {
      return true;
    }
  }
  return false;
}

function buildConformanceExamples(): DocsConformanceExample[] {
  const root = resolve("tests/conformance");
  const picked: DocsConformanceExample[] = [];

  for (const category of DOCS_EXAMPLE_CATEGORIES) {
    const dir = join(root, category);
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      continue;
    }
    let takenInCategory = 0;
    for (const file of entries) {
      if (takenInCategory >= 3) break;
      if (!file.endsWith(".puls")) continue;
      const stem = file.slice(0, -5);
      const expectedPath = join(dir, `${stem}.expected`);
      let expectedRaw = "";
      try {
        expectedRaw = readFileSync(expectedPath, "utf8").trimEnd();
      } catch {
        continue;
      }
      if (
        !expectedRaw ||
        expectedRaw.startsWith("!") ||
        expectedRaw === "runtime" ||
        expectedRaw === "semantic" ||
        expectedRaw === "compile" ||
        expectedRaw === "parse"
      ) {
        continue;
      }
      const code = readFileSync(join(dir, file), "utf8").trimEnd();
      const lines = code.split("\n");
      if (lines.length > 36) continue;
      if (hasNonBrowserModuleSyntax(code)) continue;

      picked.push({
        id: `${category}/${stem}`,
        category,
        title: stem.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        path: `tests/conformance/${category}/${file}`,
        code,
        expected: expectedRaw,
        runnable: true,
      });
      takenInCategory++;
    }
  }

  return picked;
}

const functions = buildFunctions();
const examples = buildExamples();
const conformanceCount = countConformanceCases(resolve("tests/conformance"));
const conformanceExamples = buildConformanceExamples();
const opcodeEntries = Object.entries(Opcode)
  .filter(([, value]) => typeof value === "number")
  .map(([name, code]) => ({
    code: code as number,
    name,
    operands: TWO_OPERAND_OPCODES.has(code as number) ? 2 : ONE_OPERAND_OPCODES.has(code as number) ? 1 : 0,
  }))
  .sort((a, b) => a.code - b.code);

const manifestSchema = JSON.parse(readFileSync(resolve("contracts/app_manifest.schema.json"), "utf8"));
const exampleManifest = JSON.parse(readFileSync(resolve("contracts/fixtures/manifest/valid-full.json"), "utf8"));
const hostApiRaw = readFileSync(resolve("vm/hostapi.json"), "utf8");
const benchmarksBaseline = JSON.parse(readFileSync(resolve("docs/benchmarks-baseline.json"), "utf8"));

const manifestScopes: string[] = manifestSchema?.properties?.permissions?.properties?.scopes?.items?.enum ?? [];
const supportedBytecodeVersions = [0, 1, 2, 3, 4];

const meta = {
  version: pkg.version,
  specVersion: "1.0",
  bytecodeVersion: BYTECODE_VERSION,
  supportedBytecodeVersions,
  manifestSchemaVersion: "1.0",
  opcodeCount: opcodeEntries.length,
  totalFunctions: functions.length,
  coreFunctions: functions.filter((f) => f.provider === "core").length,
  hostFunctions: functions.filter((f) => f.provider === "host").length,
  capabilities: [...new Set(functions.map((f) => f.capability).filter(Boolean))] as string[],
  conformanceCount,
};

const versionMetadata = {
  name: pkg.name,
  languageVersion: pkg.version,
  specVersion: meta.specVersion,
  bytecodeFormat: BYTECODE_FORMAT,
  bytecodeVersion: BYTECODE_VERSION,
  supportedBytecodeVersions,
  opcodeCount: opcodeEntries.length,
  manifestSchemaId: manifestSchema.$id ?? "https://pulsaros.dev/schemas/app_manifest.schema.json",
  manifestSchemaVersion: "1.0",
  sdkProtocolVersion: "1.0.0",
  totalFunctions: meta.totalFunctions,
  coreFunctions: meta.coreFunctions,
  hostFunctions: meta.hostFunctions,
  capabilities: meta.capabilities,
  manifestScopes,
  conformanceCount,
  repository: "https://github.com/PulsarDynamics/pulsarscript",
  goModule: "github.com/PulsarDynamics/pulsarscript/vm",
};

const runtimeLimits = {
  source: "vm/vm.go",
  catchableLimits: {
    MaxCallDepth: 256,
    MaxStackDepth: 1024,
  },
  profiles: {
    RPCVMConfig: {
      MaxSteps: 250_000,
      MaxDurationMs: 1_500,
      MaxStringBytes: 1_048_576,
      MaxCollectionLen: 100_000,
      MaxHeapCount: 250_000,
      MaxMemoryBytes: 16_777_216,
      MaxCallDepth: 256,
      MaxStackDepth: 1024,
      uncatchableErrors: ["ErrStepBudgetExceeded", "ErrTimeBudgetExceeded", "ErrMemoryLimit"],
    },
    ServiceVMConfig: {
      MaxSteps: 10_000_000,
      MaxDurationMs: 10_000,
      MaxStringBytes: 4_194_304,
      MaxCollectionLen: 100_000,
      MaxHeapCount: 500_000,
      MaxMemoryBytes: 67_108_864,
      MaxCallDepth: 256,
      MaxStackDepth: 1024,
      uncatchableErrors: ["ErrStepBudgetExceeded", "ErrTimeBudgetExceeded", "ErrMemoryLimit"],
    },
    DefaultVMConfig: {
      MaxSteps: 10_000_000,
      MaxDurationMs: 10_000,
      MaxStringBytes: 16_777_216,
      MaxCollectionLen: 1_000_000,
      MaxHeapCount: 1_000_000,
      MaxMemoryBytes: 268_435_456,
      MaxCallDepth: 256,
      MaxStackDepth: 1024,
      uncatchableErrors: ["ErrStepBudgetExceeded", "ErrTimeBudgetExceeded", "ErrMemoryLimit"],
    },
  },
  uncatchableSentinelErrors: [
    "ErrStepBudgetExceeded",
    "ErrTimeBudgetExceeded",
    "ErrMemoryLimit",
    "ErrYielded",
    "ErrSuspended",
  ],
};

const payload = {
  meta,
  functions,
  examples,
};

const outPath = new URL("../site/site-data.js", import.meta.url).pathname;
const banner = "// Generated by scripts/gen-site-data.ts from vm/hostapi.json and PulsarScript compiler.\n";
await Bun.write(outPath, `${banner}globalThis.PULSARSCRIPT_SITE_DATA = ${JSON.stringify(payload, null, 2)};\n`);

const specMarkdown = readFileSync(resolve("SPEC.md"), "utf8");
const quickRefMarkdown = readFileSync(resolve("QUICK_REFERENCE.md"), "utf8");
const guideMarkdown = readFileSync(resolve("docs/first-app-guide.md"), "utf8");
const decoratorsGuideMarkdown = readFileSync(resolve("docs/decorators-guide.md"), "utf8");
const securityMarkdown = readFileSync(resolve("docs/security.md"), "utf8");
const errorsMarkdown = readFileSync(resolve("docs/errors.md"), "utf8");
const aiGuideMarkdown = readFileSync(resolve("docs/ai-guide.md"), "utf8");
const benchmarksMarkdown = readFileSync(resolve("docs/benchmarks.md"), "utf8");
const gettingStartedMarkdown = readFileSync(resolve("docs/getting-started.md"), "utf8");
const languageRefMarkdown = readFileSync(resolve("docs/language-reference.md"), "utf8");
const stdlibManualMarkdown = readFileSync(resolve("docs/standard-library.md"), "utf8");
const toolingEcosystemMarkdown = readFileSync(resolve("docs/tooling-and-ecosystem.md"), "utf8");
const releaseNotesMarkdown = readFileSync(resolve("docs/release-notes-and-migration.md"), "utf8");
const fileManagerRefPuls = readFileSync(resolve("examples/file-manager-reference.puls"), "utf8");
const fileManagerUtilsPuls = readFileSync(resolve("examples/file-manager-utils.puls"), "utf8");

const sdkReference = {
  protocolVersion: "1.0.0",
  bridgeGlobals: [
    {
      name: "Pulsar.script.call(handler, args)",
      returns: "Promise<any>",
      description: "Invokes a named RPC handler registered via registerHandler(name, fn) in the app script VM.",
    },
    {
      name: "Pulsar.events.on(eventName, callback)",
      returns: "() => void",
      description: "Subscribes UI components to events emitted from script handlers via emit(name, payload).",
    },
    {
      name: "Pulsar.info",
      returns: "{ appId, version, scopes }",
      description: "Exposes verified manifest metadata and granted permission scopes for the running bundle.",
    },
    {
      name: "Pulsar.theme",
      returns: "{ name, scheme, vars }",
      description: "Provides the active host theme snapshot (light/dark scheme and CSS custom properties).",
    },
    {
      name: "Pulsar.os.openUrl(url)",
      returns: "Promise<boolean>",
      description: "Prompts the desktop host to open a vetted http:/https: URL after explicit user confirmation.",
    },
  ],
  cliCommands: [
    {
      cmd: "bun run fmt <files...>",
      description: "Canonical PulsarScript formatter (DX-01). Use --check in CI or --stdin in editor integrations.",
    },
    {
      cmd: "bun run lint <files...>",
      description: "Static linter checking unused bindings, shadowing, host signatures, and AppManifest capability scopes (DX-02).",
    },
    {
      cmd: "bun run lsp",
      description: "Starts the stdio PulsarScript Language Server (diagnostics, completion, hover, signatures, go-to-definition) (DX-03).",
    },
    {
      cmd: "bun run compile -- -g -s main.puls main.json",
      description: "Compiles .puls (linking relative ./ modules and pulsar:decorators) to Bytecode v4 JSON with source maps and local names.",
    },
    {
      cmd: "cd vm && go run ./cmd/vmrun -debug ../main.json",
      description: "Runs Bytecode v4 inside the Go VM interactive breakpoint & step debugger (DX-05).",
    },
  ],
};

const docsPayload = {
  meta,
  versionMetadata,
  runtimeLimits,
  benchmarksBaseline,
  functions,
  examples,
  conformanceExamples,
  specMarkdown,
  quickRefMarkdown,
  guideMarkdown,
  decoratorsGuideMarkdown,
  securityMarkdown,
  errorsMarkdown,
  aiGuideMarkdown,
  benchmarksMarkdown,
  decoratorLibraryExports: PULSAR_DECORATORS_EXPORTS,
  manifestSchema,
  exampleManifest,
  sdkReference,
};

const docsOutPath = new URL("../site/docs-data.js", import.meta.url).pathname;
const docsBanner = "// Generated by scripts/gen-site-data.ts from SPEC.md, docs/*, vm/hostapi.json, contracts, and tests/conformance.\n";
await Bun.write(
  docsOutPath,
  `${docsBanner}globalThis.PULSARSCRIPT_DOCS_DATA = ${JSON.stringify(docsPayload, null, 2)};\n`,
);

// --- Machine-readable JSON files under site/schemas/ ---
const siteDir = resolve("site");
const schemasDir = join(siteDir, "schemas");
const docsDir = join(siteDir, "docs");
const docsExamplesDir = join(docsDir, "examples");
mkdirSync(schemasDir, { recursive: true });
mkdirSync(docsExamplesDir, { recursive: true });

const coreFunctions = functions.filter((f) => f.provider === "core");
const hostFunctions = functions.filter((f) => f.provider === "host");

const stdlibJson = {
  version: pkg.version,
  specVersion: meta.specVersion,
  coreFunctionCount: coreFunctions.length,
  functions: coreFunctions,
  decoratorModule: "pulsar:decorators",
  decoratorExports: PULSAR_DECORATORS_EXPORTS,
};

const bytecodeOpcodesJson = {
  format: BYTECODE_FORMAT,
  currentVersion: BYTECODE_VERSION,
  supportedVersions: supportedBytecodeVersions,
  headerFields: ["format", "version", "compiler", "sourceHash"],
  versionHistory: [
    { version: 0, notes: "Headerless legacy chunk format (pre-SPEC v0.4); still loaded." },
    { version: 1, notes: "Adds header {format, version, compiler, sourceHash}." },
    { version: 2, notes: "Adds INDEX_GET, INDEX_SET, MOD, FUNC, CALL_VALUE, ITER_ITEMS (SPEC v0.5)." },
    { version: 3, notes: "Adds CLOSURE, GET_UPVALUE, SET_UPVALUE, CLOSE_UPVALUE and source maps (SPEC v1.0)." },
    { version: 4, notes: "Adds CALL_APPLY and FunctionEntry.variadic for rest parameters and decorators." },
  ],
  opcodeCount: opcodeEntries.length,
  opcodes: opcodeEntries,
};

writeFileSync(join(schemasDir, "version-metadata.json"), `${JSON.stringify(versionMetadata, null, 2)}\n`, "utf8");
writeFileSync(join(schemasDir, "hostapi.json"), hostApiRaw.endsWith("\n") ? hostApiRaw : `${hostApiRaw}\n`, "utf8");
writeFileSync(join(schemasDir, "stdlib.json"), `${JSON.stringify(stdlibJson, null, 2)}\n`, "utf8");
writeFileSync(
  join(schemasDir, "app-manifest.schema.json"),
  `${JSON.stringify(manifestSchema, null, 2)}\n`,
  "utf8",
);
writeFileSync(
  join(schemasDir, "bytecode-opcodes.json"),
  `${JSON.stringify(bytecodeOpcodesJson, null, 2)}\n`,
  "utf8",
);
writeFileSync(join(schemasDir, "runtime-limits.json"), `${JSON.stringify(runtimeLimits, null, 2)}\n`, "utf8");
writeFileSync(
  join(schemasDir, "conformance-examples.json"),
  `${JSON.stringify(conformanceExamples, null, 2)}\n`,
  "utf8",
);
writeFileSync(join(schemasDir, "benchmarks.json"), `${JSON.stringify(benchmarksBaseline, null, 2)}\n`, "utf8");

// --- Static Markdown & example files under site/docs/ ---
function buildStdlibMarkdown(): string {
  const byCategory = new Map<string, SiteFunctionEntry[]>();
  for (const fn of coreFunctions) {
    const arr = byCategory.get(fn.category) ?? [];
    arr.push(fn);
    byCategory.set(fn.category, arr);
  }
  const lines: string[] = [
    `# PulsarScript Standard Library (${coreFunctions.length} Core Built-ins + \`pulsar:decorators\`)`,
    "",
    `Generated directly from \`vm/hostapi.json\` and \`stdlib/decorators.ts\` for PulsarScript v${pkg.version}.`,
    "",
  ];
  for (const [category, entries] of byCategory) {
    lines.push(`## ${category}`, "");
    lines.push("| Signature | Returns | Behavior |");
    lines.push("| --- | --- | --- |");
    for (const fn of entries) {
      lines.push(`| \`${fn.signature}\` | \`${fn.returns}\` | ${fn.doc} |`);
    }
    lines.push("");
  }
  lines.push("## Standard Module: `\"pulsar:decorators\"`", "");
  lines.push("| Export | Kind | Description |");
  lines.push("| --- | --- | --- |");
  for (const exp of PULSAR_DECORATORS_EXPORTS) {
    lines.push(`| \`${exp.signature}\` | \`${exp.kind}\` | ${exp.doc} |`);
  }
  lines.push("");
  return lines.join("\n");
}

function buildHostApiMarkdown(): string {
  const byCap = new Map<string, SiteFunctionEntry[]>();
  for (const fn of hostFunctions) {
    const cap = fn.capability ?? "host";
    const arr = byCap.get(cap) ?? [];
    arr.push(fn);
    byCap.set(cap, arr);
  }
  const lines: string[] = [
    `# PulsarOS Host API Reference (${hostFunctions.length} Capability-Gated Functions)`,
    "",
    "Host functions are provided by the embedding host and gated by `AppManifest.json` `permissions.scopes`.",
    "Calling a host function without declaring its scope raises a lint error (`missing-capability`) and a runtime `ERR_PERMISSION`.",
    "",
  ];
  for (const [cap, entries] of byCap) {
    lines.push(`## Capability: \`${cap}\``, "");
    lines.push("| Signature | Returns | Behavior |");
    lines.push("| --- | --- | --- |");
    for (const fn of entries) {
      lines.push(`| \`${fn.signature}\` | \`${fn.returns}\` | ${fn.doc} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function buildManifestMarkdown(): string {
  const required = Array.isArray(manifestSchema.required) ? manifestSchema.required : [];
  const props = manifestSchema.properties ?? {};
  const lines: string[] = [
    "# PulsarOS AppManifest Reference",
    "",
    `Schema: \`${versionMetadata.manifestSchemaId}\` (generated from \`contracts/app_manifest.schema.json\`).`,
    "",
    `Required top-level fields: ${required.map((r: string) => `\`${r}\``).join(", ")}.`,
    "",
    "| Field | Type / Format | Description |",
    "| --- | --- | --- |",
  ];
  for (const [key, prop] of Object.entries(props) as [string, { type?: string | string[]; description?: string }][]) {
    const typeStr = Array.isArray(prop.type) ? prop.type.join(" | ") : prop.type || "object";
    const badge = required.includes(key) ? " (required)" : "";
    lines.push(`| \`${key}\`${badge} | \`${typeStr}\` | ${prop.description || "Object configuration."} |`);
  }
  lines.push("", "## Full Valid Example", "", "```json", JSON.stringify(exampleManifest, null, 2), "```", "");
  return lines.join("\n");
}

function buildExamplesMarkdown(): string {
  const lines: string[] = [
    "# PulsarScript Verified Examples",
    "",
    "Compiled showcase programs and CI-verified conformance examples from `tests/conformance/`.",
    "",
    "## Showcase Programs",
    "",
  ];
  for (const ex of examples) {
    lines.push(`### ${ex.title}`, "", ex.summary, "", "```puls", ex.source, "```", "", "Output:", "", "```text", ex.output, "```", "");
  }
  lines.push("## Verified Conformance Examples", "");
  for (const ex of conformanceExamples) {
    lines.push(`### ${ex.title} (\`${ex.path}\`)`, "", "```puls", ex.code, "```", "", "Expected output:", "", "```text", ex.expected, "```", "");
  }
  return lines.join("\n");
}

const stdlibMarkdown = buildStdlibMarkdown();
const hostApiMarkdown = buildHostApiMarkdown();
const manifestMarkdown = buildManifestMarkdown();
const examplesMarkdown = buildExamplesMarkdown();

writeFileSync(join(docsDir, "spec.md"), specMarkdown, "utf8");
writeFileSync(join(docsDir, "quick-reference.md"), quickRefMarkdown, "utf8");
writeFileSync(join(docsDir, "first-app-guide.md"), guideMarkdown, "utf8");
writeFileSync(join(docsDir, "decorators-guide.md"), decoratorsGuideMarkdown, "utf8");
writeFileSync(join(docsDir, "security.md"), securityMarkdown, "utf8");
writeFileSync(join(docsDir, "errors.md"), errorsMarkdown, "utf8");
writeFileSync(join(docsDir, "ai-guide.md"), aiGuideMarkdown, "utf8");
writeFileSync(join(docsDir, "benchmarks.md"), benchmarksMarkdown, "utf8");
writeFileSync(join(docsDir, "getting-started.md"), gettingStartedMarkdown, "utf8");
writeFileSync(join(docsDir, "language-reference.md"), languageRefMarkdown, "utf8");
writeFileSync(join(docsDir, "standard-library.md"), stdlibManualMarkdown, "utf8");
writeFileSync(join(docsDir, "tooling-and-ecosystem.md"), toolingEcosystemMarkdown, "utf8");
writeFileSync(join(docsDir, "release-notes-and-migration.md"), releaseNotesMarkdown, "utf8");
writeFileSync(join(docsDir, "stdlib.md"), stdlibMarkdown, "utf8");
writeFileSync(join(docsDir, "host-api.md"), hostApiMarkdown, "utf8");
writeFileSync(join(docsDir, "manifest.md"), manifestMarkdown, "utf8");
writeFileSync(join(docsDir, "examples.md"), examplesMarkdown, "utf8");
writeFileSync(join(docsExamplesDir, "file-manager-reference.puls"), fileManagerRefPuls, "utf8");
writeFileSync(join(docsExamplesDir, "file-manager-utils.puls"), fileManagerUtilsPuls, "utf8");

// --- Copy compiled Typst PDF manuals into site/pdf/ ---
const srcPdfDir = resolve("docs/pdf");
const sitePdfDir = join(siteDir, "pdf");
mkdirSync(sitePdfDir, { recursive: true });
const copiedPdfs: string[] = [];
if (existsSync(srcPdfDir)) {
  for (const name of readdirSync(srcPdfDir).sort()) {
    if (!name.endsWith(".pdf")) continue;
    copyFileSync(join(srcPdfDir, name), join(sitePdfDir, name));
    copiedPdfs.push(name);
  }
}

// --- AI discovery files at site root ---
const SITE_ORIGIN = "https://pulsarscript.pulsarsoftwares.com";

const llmsTxt = `# PulsarScript

> Sandboxed scripting language (.puls -> Bytecode v4) and capability-gated Go VM for PulsarOS applications.
> Version: ${pkg.version} · Language SPEC: v${meta.specVersion} · Bytecode: v${BYTECODE_VERSION} (loads v0–v${BYTECODE_VERSION}) · ${meta.totalFunctions} functions (${meta.coreFunctions} core, ${meta.hostFunctions} host) · ${meta.conformanceCount} dual-runtime conformance tests.

PulsarScript has three layers:
1. Language: JavaScript-like syntax with explicit semantics (nil and false are the ONLY falsy values; 0 and "" are truthy; D15 Copy-on-Write value semantics; no ++/--, switch, do..while, or arrow functions).
2. Compiler & Tooling: Build-time module linker, static analyzer, Bytecode v4 JSON compiler, formatter (bun run fmt), manifest-aware linter (bun run lint), LSP (bun run lsp), and Script Studio.
3. Runtime: Go VM (github.com/PulsarDynamics/pulsarscript/vm) with pre-execution VerifyModule, capability-gated HostCall dispatch, and uncatchable step/time/memory budgets.

## Documentation (Markdown)

- [AI Coding Agent Guide](${SITE_ORIGIN}/docs/ai-guide.md): JS-to-PulsarScript traps, valid/invalid patterns, and verification workflow.
- [Language Specification (SPEC v1.0)](${SITE_ORIGIN}/docs/spec.md): Authoritative grammar, types, semantics, stdlib, and Bytecode v4 format.
- [First-App Guide (Disk Peek)](${SITE_ORIGIN}/docs/first-app-guide.md): End-to-end onboarding tutorial from AppManifest to WASM debugging.
- [Quick Reference](${SITE_ORIGIN}/docs/quick-reference.md): Concise syntax and REPL cheatsheet.
- [Security & Threat Model](${SITE_ORIGIN}/docs/security.md): Default-deny isolation, capability scopes, budgets, and host responsibilities.
- [Error Reference](${SITE_ORIGIN}/docs/errors.md): Compile, linker, linter, verification, ScriptError codes, and uncatchable limits.
- [Decorators Guide](${SITE_ORIGIN}/docs/decorators-guide.md): @handler, @on, @deprecated, pulsar:decorators, and custom decorator libraries.
- [Standard Library Reference](${SITE_ORIGIN}/docs/stdlib.md): All 80 pure core functions and 13 pulsar:decorators exports.
- [Host API Reference](${SITE_ORIGIN}/docs/host-api.md): All 20 capability-gated PulsarOS host functions.
- [AppManifest Reference](${SITE_ORIGIN}/docs/manifest.md): Bundle manifest fields and example AppManifest.json.
- [Verified Examples](${SITE_ORIGIN}/docs/examples.md): Compiled showcase programs and conformance cases.
- [Benchmarks & Reproduction](${SITE_ORIGIN}/docs/benchmarks.md): Apple M1 Pro measurements and Go benchmark commands.
- [Getting Started Manual](${SITE_ORIGIN}/docs/getting-started.md): Step-by-step onboarding and idioms guide.
- [Language Reference Manual](${SITE_ORIGIN}/docs/language-reference.md): Complete syntax, types, semantics, and edge cases.
- [Standard Library Manual](${SITE_ORIGIN}/docs/standard-library.md): Complete built-in modules, functions, parameters, and errors.
- [Tooling & Ecosystem Guide](${SITE_ORIGIN}/docs/tooling-and-ecosystem.md): pulsarc, formatter, linter, LSP, VS Code, and WASM setup.
- [Release Notes & Migration Guide](${SITE_ORIGIN}/docs/release-notes-and-migration.md): Version history, v1.4.1 changes, and upgrade steps.

## PDF Handbooks

- [Complete Handbook (PDF)](${SITE_ORIGIN}/pdf/pulsarscript-handbook.pdf): Combined Typst PDF handbook covering all 5 manuals.
- [Getting Started (PDF)](${SITE_ORIGIN}/pdf/getting-started.pdf)
- [Language Reference (PDF)](${SITE_ORIGIN}/pdf/language-reference.pdf)
- [Standard Library (PDF)](${SITE_ORIGIN}/pdf/standard-library.pdf)
- [Tooling & Ecosystem (PDF)](${SITE_ORIGIN}/pdf/tooling-and-ecosystem.pdf)
- [Release Notes & Migration (PDF)](${SITE_ORIGIN}/pdf/release-notes-and-migration.pdf)

## Machine-Readable Schemas & Metadata (JSON)

- [Version & Compatibility Metadata](${SITE_ORIGIN}/schemas/version-metadata.json): Language, spec, bytecode, manifest, and API counts.
- [Host & Core API Registry](${SITE_ORIGIN}/schemas/hostapi.json): Canonical vm/hostapi.json defining all 100 functions.
- [Standard Library JSON](${SITE_ORIGIN}/schemas/stdlib.json): Structured core built-ins and pulsar:decorators exports.
- [AppManifest JSON Schema](${SITE_ORIGIN}/schemas/app-manifest.schema.json): Draft 2020-12 schema for AppManifest.json.
- [Bytecode v4 Opcodes](${SITE_ORIGIN}/schemas/bytecode-opcodes.json): All 53 opcodes (0..52), operand counts, and version history.
- [Runtime Limits](${SITE_ORIGIN}/schemas/runtime-limits.json): Exact RPCVMConfig, ServiceVMConfig, and DefaultVMConfig caps.
- [Conformance Examples](${SITE_ORIGIN}/schemas/conformance-examples.json): Verified .puls snippets and expected stdout.
- [Benchmark Baseline](${SITE_ORIGIN}/schemas/benchmarks.json): Raw benchmark baseline metrics.

## Complete Bundle & Interactive Portal

- [Full Documentation Bundle (llms-full.txt)](${SITE_ORIGIN}/llms-full.txt): Single-file plain-text concatenation of core docs for LLM ingestion.
- [Documentation Portal](${SITE_ORIGIN}/docs): HTML documentation portal with search and filters.
- [Interactive Script Studio](${SITE_ORIGIN}/): Landing page with live Go VM (WebAssembly) editor and debugger.
- [Source Repository](https://github.com/PulsarDynamics/pulsarscript): Compiler, TypeScript interpreter, Go VM, and conformance suite.
`;

const llmsFullTxt = [
  `# PulsarScript v${pkg.version} — Complete Documentation Bundle`,
  "",
  "```json",
  JSON.stringify(versionMetadata, null, 2),
  "```",
  "",
  "---",
  "",
  aiGuideMarkdown.trim(),
  "",
  "---",
  "",
  guideMarkdown.trim(),
  "",
  "---",
  "",
  decoratorsGuideMarkdown.trim(),
  "",
  "---",
  "",
  securityMarkdown.trim(),
  "",
  "---",
  "",
  errorsMarkdown.trim(),
  "",
  "---",
  "",
  specMarkdown.trim(),
  "",
  "---",
  "",
  quickRefMarkdown.trim(),
  "",
  "---",
  "",
  manifestMarkdown.trim(),
  "",
  "---",
  "",
  benchmarksMarkdown.trim(),
  "",
  "---",
  "",
  examplesMarkdown.trim(),
  "",
].join("\n");

const robotsTxt = `User-agent: *
Allow: /

# AI Agent Entry Points
# ${SITE_ORIGIN}/llms.txt
# ${SITE_ORIGIN}/llms-full.txt

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;

const sitemapUrls = [
  "/",
  "/docs",
  "/llms.txt",
  "/llms-full.txt",
  "/docs/spec.md",
  "/docs/quick-reference.md",
  "/docs/first-app-guide.md",
  "/docs/decorators-guide.md",
  "/docs/security.md",
  "/docs/errors.md",
  "/docs/ai-guide.md",
  "/docs/benchmarks.md",
  "/docs/getting-started.md",
  "/docs/language-reference.md",
  "/docs/standard-library.md",
  "/docs/tooling-and-ecosystem.md",
  "/docs/release-notes-and-migration.md",
  "/docs/stdlib.md",
  "/docs/host-api.md",
  "/docs/manifest.md",
  "/docs/examples.md",
  "/docs/examples/file-manager-reference.puls",
  "/docs/examples/file-manager-utils.puls",
  ...copiedPdfs.map((name) => `/pdf/${name}`),
  "/schemas/version-metadata.json",
  "/schemas/hostapi.json",
  "/schemas/stdlib.json",
  "/schemas/app-manifest.schema.json",
  "/schemas/bytecode-opcodes.json",
  "/schemas/runtime-limits.json",
  "/schemas/conformance-examples.json",
  "/schemas/benchmarks.json",
];

const sitemapXml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...sitemapUrls.map((u) => `  <url><loc>${SITE_ORIGIN}${u}</loc></url>`),
  "</urlset>",
  "",
].join("\n");

writeFileSync(join(siteDir, "llms.txt"), llmsTxt, "utf8");
writeFileSync(join(siteDir, "llms-full.txt"), llmsFullTxt, "utf8");
writeFileSync(join(siteDir, "robots.txt"), robotsTxt, "utf8");
writeFileSync(join(siteDir, "sitemap.xml"), sitemapXml, "utf8");

// --- Static HTML Pre-rendering Helpers ---
function escapeHtml(text: unknown): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function countLines(source: string): number {
  return source === "" ? 1 : String(source).split(/\r?\n/).length;
}

function renderNumberedCode(source: string): string {
  return String(source || "")
    .split(/\r?\n/)
    .map((line) => `<span class="code-line">${escapeHtml(line)}</span>`)
    .join("");
}

function sanitizeHref(href: string): string {
  const trimmed = href.trim();
  if (/^(https?:\/\/|\/|\.\/|\.\.\/|#)/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return "#";
}

function formatInlineHtml(text: string): string {
  let html = escapeHtml(text);
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, url) => {
    return `<a href="${sanitizeHref(url)}">${label}</a>`;
  });
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return html;
}

function isBrowserRunnablePuls(codeBody: string): boolean {
  if (/^\s*export\b/m.test(codeBody)) return false;
  const importLines = String(codeBody).match(/^\s*import\b.*$/gm) || [];
  for (const line of importLines) {
    if (!/\bfrom\s*"pulsar:decorators"\s*;?/.test(line)) {
      return false;
    }
  }
  return true;
}

function renderMarkdownHtml(mdText: string, allowStudioButtons: boolean): string {
  const lines = String(mdText || "").split(/\r?\n/);
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const codeBody = codeLines.join("\n");
      const isPulsSnippet = lang === "puls" || lang === "pulsarscript";
      const isRunnableSnippet = allowStudioButtons && isPulsSnippet && isBrowserRunnablePuls(codeBody);
      const lineCount = countLines(codeBody);
      const lineLabel = `${lineCount}${lineCount === 1 ? " line" : " lines"}`;
      out.push('<div class="docs-code-wrap">');
      if (isPulsSnippet) {
        out.push(`<pre class="code-block has-lines" tabindex="0"><code>${renderNumberedCode(codeBody)}</code></pre>`);
        out.push(`<div class="docs-code-footer"><span class="code-line-count">${escapeHtml(lineLabel)}</span>`);
        if (isRunnableSnippet) {
          out.push(
            `<button class="btn btn-secondary docs-try-btn" type="button" data-open-studio="${escapeHtml(
              encodeURIComponent(codeBody),
            )}">Open in Script Studio</button>`,
          );
        }
        out.push("</div>");
      } else {
        out.push(`<pre class="code-block" tabindex="0"><code>${escapeHtml(codeBody)}</code></pre>`);
      }
      out.push("</div>");
      continue;
    }

    if (/^\|.+\|$/.test(line.trim()) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const headers = line
        .trim()
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      i += 2;
      out.push('<div class="docs-table-wrap"><table class="docs-table"><thead><tr>');
      for (const h of headers) {
        out.push(`<th>${formatInlineHtml(h)}</th>`);
      }
      out.push("</tr></thead><tbody>");
      while (i < lines.length && /^\|.+\|$/.test(lines[i].trim())) {
        const cols = lines[i]
          .trim()
          .slice(1, -1)
          .split("|")
          .map((c) => c.trim());
        out.push("<tr>");
        for (const c of cols) {
          out.push(`<td>${formatInlineHtml(c)}</td>`);
        }
        out.push("</tr>");
        i++;
      }
      out.push("</tbody></table></div>");
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (headingMatch) {
      // Map # -> h2, ## -> h3, ###/#### -> h4 so the page always has strictly one <h1>.
      const level = Math.min(4, headingMatch[1].length + 1);
      out.push(`<h${level}>${formatInlineHtml(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      out.push("<hr />");
      i++;
      continue;
    }

    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote><p>${formatInlineHtml(quoteLines.join(" "))}</p></blockquote>`);
      continue;
    }

    if (/^(\d+\.\s+|[-*]\s+)/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      out.push(ordered ? "<ol>" : "<ul>");
      while (i < lines.length && (ordered ? /^\d+\.\s+/.test(lines[i]) : /^[-*]\s+/.test(lines[i]))) {
        const itemText = lines[i].replace(/^(\d+\.\s+|[-*]\s+)/, "");
        i++;
        out.push(`<li>${formatInlineHtml(itemText)}</li>`);
      }
      out.push(ordered ? "</ol>" : "</ul>");
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|```|---+|>\s?|\d+\.\s+|[-*]\s+|\|.+\|$)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${formatInlineHtml(paraLines.join(" "))}</p>`);
  }

  return out.join("\n");
}

function renderIndexApiRows(): string {
  return functions
    .map((fn) => {
      const badgeClass = fn.provider === "core" ? "badge badge-core" : "badge badge-cap";
      const accessLabel = fn.provider === "core" ? "core" : fn.capability || "host";
      return [
        "              <tr>",
        `                <th scope="row"><code>${escapeHtml(fn.signature)}</code></th>`,
        `                <td data-label="Category">${escapeHtml(fn.category)}</td>`,
        `                <td data-label="Access"><span class="${badgeClass}">${escapeHtml(accessLabel)}</span></td>`,
        `                <td data-label="Returns"><code>${escapeHtml(fn.returns)}</code></td>`,
        `                <td data-label="Behavior">${escapeHtml(fn.doc)}</td>`,
        "              </tr>",
      ].join("\n");
    })
    .join("\n");
}

function renderDocsStatsHtml(): string {
  return [
    `<span class="badge badge-core">${escapeHtml(meta.totalFunctions)} Built-in / Host Functions</span>`,
    `<span class="badge badge-core">${escapeHtml(meta.conformanceCount)} Conformance Cases</span>`,
    `<span class="badge badge-cap">SPEC v${escapeHtml(meta.specVersion)} · Bytecode v${escapeHtml(meta.bytecodeVersion)}</span>`,
    `<span class="badge badge-core">${escapeHtml(meta.opcodeCount)} VM Opcodes</span>`,
  ].join("");
}

function renderDocsDecoratorExportsHtml(): string {
  return PULSAR_DECORATORS_EXPORTS.map(
    (entry) =>
      `<article class="card docs-api-card">` +
      `<div class="docs-api-head"><code>${escapeHtml(entry.signature)}</code>` +
      `<span class="badge badge-core">${escapeHtml(entry.kind)}</span></div>` +
      `<p>${formatInlineHtml(entry.doc)}</p>` +
      `</article>`,
  ).join("\n");
}

function renderDocsSdkHtml(): string {
  const sdkHtml = ['<article class="card docs-card"><h3>App UI SDK Bridge</h3><ul class="docs-list">'];
  for (const entry of sdkReference.bridgeGlobals) {
    sdkHtml.push(
      `<li><code>${escapeHtml(entry.name)}</code> &rarr; <code>${escapeHtml(entry.returns)}</code><p>${escapeHtml(
        entry.description,
      )}</p></li>`,
    );
  }
  sdkHtml.push("</ul></article>");

  const cliHtml = ['<article class="card docs-card"><h3>Developer CLI Workflows</h3><ul class="docs-list">'];
  for (const entry of sdkReference.cliCommands) {
    cliHtml.push(`<li><code>${escapeHtml(entry.cmd)}</code><p>${escapeHtml(entry.description)}</p></li>`);
  }
  cliHtml.push("</ul></article>");

  return `${sdkHtml.join("\n")}\n${cliHtml.join("\n")}`;
}

function renderDocsRegistryHtml(): string {
  return functions
    .map((fn) => {
      const capPill = fn.capability
        ? `<span class="badge badge-cap">cap: ${escapeHtml(fn.capability)}</span>`
        : '<span class="badge badge-core">core</span>';
      return (
        `<article class="card docs-api-card">` +
        `<div class="docs-api-head"><code>${escapeHtml(fn.signature)}</code>${capPill}</div>` +
        `<p>${escapeHtml(fn.doc)}</p>` +
        `</article>`
      );
    })
    .join("\n");
}

function renderDocsManifestHtml(): string {
  const required = Array.isArray(manifestSchema.required) ? manifestSchema.required : [];
  const props = manifestSchema.properties ?? {};
  const html: string[] = [
    `<p>Required top-level fields: ${required.map((r: string) => `<code>${escapeHtml(r)}</code>`).join(", ")}.</p>`,
    '<div class="docs-table-wrap"><table class="docs-table"><thead><tr><th>Field</th><th>Type / Format</th><th>Description</th></tr></thead><tbody>',
  ];
  for (const [key, prop] of Object.entries(props) as [string, { type?: string | string[]; description?: string }][]) {
    const typeStr = Array.isArray(prop.type) ? prop.type.join(" | ") : prop.type || "object";
    const badge = required.includes(key) ? " (required)" : "";
    html.push(
      `<tr><td><code>${escapeHtml(key)}</code>${escapeHtml(badge)}</td><td><code>${escapeHtml(
        typeStr,
      )}</code></td><td>${escapeHtml(prop.description || "")}</td></tr>`,
    );
  }
  html.push("</tbody></table></div>");
  if (exampleManifest) {
    html.push("<h3>Full Valid AppManifest Example</h3>");
    html.push(`<pre class="code-block" tabindex="0"><code>${escapeHtml(JSON.stringify(exampleManifest, null, 2))}</code></pre>`);
  }
  return html.join("\n");
}

function renderDocsExamplesHtml(): string {
  return conformanceExamples
    .map((ex, idx) => {
      const lineCount = countLines(ex.code);
      return (
        `<article class="card docs-card">` +
        `<div class="docs-card-head"><h3>${escapeHtml(ex.title)}</h3>` +
        `<div class="docs-stat-row"><span class="code-line-count">${escapeHtml(
          `${lineCount}${lineCount === 1 ? " line" : " lines"}`,
        )}</span><span class="badge badge-core">${escapeHtml(ex.category)}</span></div></div>` +
        `<p class="docs-card-path"><code>${escapeHtml(ex.path)}</code></p>` +
        `<pre class="code-block has-lines" tabindex="0"><code>${renderNumberedCode(ex.code)}</code></pre>` +
        `<div class="output-block docs-expected-out"><span class="output-label">Expected Output</span>${escapeHtml(
          ex.expected,
        )}</div>` +
        `<div class="docs-card-actions"><button class="btn btn-secondary" type="button" data-example-index="${idx}">Open in Script Studio</button></div>` +
        `</article>`
      );
    })
    .join("\n");
}

function replaceMarkerBlock(html: string, id: string, replacement: string): string {
  const beginMarker = `<!-- gen:${id}:begin -->`;
  const endMarker = `<!-- gen:${id}:end -->`;
  const start = html.indexOf(beginMarker);
  const end = html.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing marker pair ${beginMarker} ... ${endMarker}`);
  }
  const before = html.slice(0, start + beginMarker.length);
  const after = html.slice(end);
  return `${before}\n${replacement}\n${after}`;
}

const indexHtmlPath = join(siteDir, "index.html");
let indexHtml = readFileSync(indexHtmlPath, "utf8");
if (indexHtml.includes("<!-- gen:api-rows:begin -->")) {
  indexHtml = replaceMarkerBlock(indexHtml, "api-rows", renderIndexApiRows());
}
if (indexHtml.includes("<!-- gen:index-version-pill:begin -->")) {
  indexHtml = replaceMarkerBlock(indexHtml, "index-version-pill", `v${pkg.version}`);
}
if (indexHtml.includes("<!-- gen:index-footer-version:begin -->")) {
  indexHtml = replaceMarkerBlock(indexHtml, "index-footer-version", `PulsarScript v${pkg.version}`);
}
writeFileSync(indexHtmlPath, indexHtml, "utf8");

const docsHtmlPath = join(siteDir, "docs.html");
let docsHtml = readFileSync(docsHtmlPath, "utf8");
if (docsHtml.includes("<!-- gen:docs-first-app:begin -->")) {
  if (docsHtml.includes("<!-- gen:docs-version-tag:begin -->")) {
    docsHtml = replaceMarkerBlock(docsHtml, "docs-version-tag", `v${pkg.version} · Docs`);
  }
  docsHtml = replaceMarkerBlock(
    docsHtml,
    "docs-search-meta",
    `${functions.length} functions · ${conformanceExamples.length} live examples`,
  );
  docsHtml = replaceMarkerBlock(docsHtml, "docs-stats", renderDocsStatsHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-first-app", renderMarkdownHtml(guideMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-quick-ref", renderMarkdownHtml(quickRefMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-decorators", renderMarkdownHtml(decoratorsGuideMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-decorators-exports", renderDocsDecoratorExportsHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-ai-guide", renderMarkdownHtml(aiGuideMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-sdk", renderDocsSdkHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-registry", renderDocsRegistryHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-security", renderMarkdownHtml(securityMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-errors", renderMarkdownHtml(errorsMarkdown, true));
  docsHtml = replaceMarkerBlock(docsHtml, "docs-manifest", renderDocsManifestHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-examples", renderDocsExamplesHtml());
  docsHtml = replaceMarkerBlock(docsHtml, "docs-benchmarks", renderMarkdownHtml(benchmarksMarkdown, false));
  if (docsHtml.includes("<!-- gen:docs-release-notes:begin -->")) {
    docsHtml = replaceMarkerBlock(docsHtml, "docs-release-notes", renderMarkdownHtml(releaseNotesMarkdown, true));
  }
  docsHtml = replaceMarkerBlock(docsHtml, "docs-spec", renderMarkdownHtml(specMarkdown, false));
  writeFileSync(docsHtmlPath, docsHtml, "utf8");
}

const runtimeEntry = new URL("./browser-runtime-entry.ts", import.meta.url).pathname;
const runtimeOutDir = new URL("../site", import.meta.url).pathname;
const buildRes = await Bun.build({
  entrypoints: [runtimeEntry],
  outdir: runtimeOutDir,
  naming: "pulsar-runtime.[ext]",
  target: "browser",
  format: "iife",
  minify: true,
  plugins: [
    {
      name: "browser-node-shims",
      setup(build) {
        build.onResolve({ filter: /^node:(crypto|fs|path)$/ }, (args) => ({
          path: args.path,
          namespace: "browser-node-shim",
        }));
        build.onLoad({ filter: /.*/, namespace: "browser-node-shim" }, (args) => {
          if (args.path === "node:crypto") {
            return {
              contents:
                'export function createHash() { return { update() { return this; }, digest() { return "browser-live"; } }; }',
              loader: "js",
            };
          }
          if (args.path === "node:fs") {
            return {
              contents:
                'export function existsSync() { return false; } export function readFileSync() { throw new Error("node:fs is not available in browser"); }',
              loader: "js",
            };
          }
          return {
            contents:
              'export function dirname() { return "."; } export function basename(p) { return String(p).split("/").pop() || ""; } export function relative(_from, to) { return String(to); } export function join(...p) { return p.join("/"); } export function resolve(...p) { return p.join("/"); }',
            loader: "js",
          };
        });
      },
    },
  ],
});

if (!buildRes.success) {
  for (const log of buildRes.logs) console.error(log);
  throw new Error("Failed to build site/pulsar-runtime.js");
}

const runtimeSizeKb = ((Bun.file(`${runtimeOutDir}/pulsar-runtime.js`).size ?? 0) / 1024).toFixed(1);
console.log(
  `Generated site/site-data.js (${payload.meta.totalFunctions} functions: ${payload.meta.coreFunctions} core, ${payload.meta.hostFunctions} host; ${examples.length} compiled examples), site/schemas/*, site/docs/*, llms.txt, and site/pulsar-runtime.js (${runtimeSizeKb} KB).`,
);
