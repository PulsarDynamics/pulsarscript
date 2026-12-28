// Converts PulsarScript's five core Markdown manuals into Typst 0.15 sources
// (docs/typst/*.typ) and compiles them into PDFs (docs/pdf/*.pdf), including
// a combined pulsarscript-handbook.pdf.
// Run: bun run scripts/build-typst-docs.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface DocSpec {
  id: string;
  mdFile: string;
  category: string;
  partLabel: string;
  title: string;
  subtitle: string;
}

const DOCS: DocSpec[] = [
  {
    id: "getting-started",
    mdFile: "docs/getting-started.md",
    category: "Tutorials & Onboarding",
    partLabel: "Part I",
    title: "Getting Started with PulsarScript",
    subtitle: "Mental models, idioms, and step-by-step walkthroughs for new developers.",
  },
  {
    id: "language-reference",
    mdFile: "docs/language-reference.md",
    category: "Normative Specification",
    partLabel: "Part II",
    title: "Language Reference Manual",
    subtitle: "Lexical rules, EBNF grammar, types, primitives, side effects, Bytecode v4, and VM hooks.",
  },
  {
    id: "standard-library",
    mdFile: "docs/standard-library.md",
    category: "API Reference",
    partLabel: "Part III",
    title: "Standard Library & API Documentation",
    subtitle: "All 80 core built-ins, 20 host APIs, pulsar:decorators exports, and Go/TS embedding APIs.",
  },
  {
    id: "tooling-and-ecosystem",
    mdFile: "docs/tooling-and-ecosystem.md",
    category: "Developer Ecosystem",
    partLabel: "Part IV",
    title: "Tooling & Ecosystem Guide",
    subtitle: "Compilers, runtimes, formatter, linter, LSP, VS Code extension, WASM, and CI automation.",
  },
  {
    id: "release-notes-and-migration",
    mdFile: "docs/release-notes-and-migration.md",
    category: "Releases & Upgrades",
    partLabel: "Part V",
    title: "Release Notes & Migration Guide",
    subtitle: "Compatibility policy, release history, breaking changes, and upgrade playbooks.",
  },
];

function typstStr(s: string): string {
  return JSON.stringify(s);
}

function escapeTypstText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "/" && s[i + 1] === "/") {
      out += "\\/\\/";
      i++;
      continue;
    }
    if (ch === "/" && s[i + 1] === "*") {
      out += "\\/\\*";
      i++;
      continue;
    }
    if (ch === "*" && s[i + 1] === "/") {
      out += "\\*\\/";
      i++;
      continue;
    }
    switch (ch) {
      case "\\":
      case "#":
      case "$":
      case "@":
      case "<":
      case ">":
      case "*":
      case "_":
      case "[":
      case "]":
      case "~":
      case "`":
        out += "\\" + ch;
        break;
      default:
        out += ch;
    }
  }
  return out;
}

function formatInlineTypst(text: string): string {
  // Tokenize inline code, bold+italic, links, bold, italic left-to-right.
  let out = "";
  let i = 0;

  while (i < text.length) {
    // Escaped pipe from Markdown tables.
    if (text[i] === "\\" && text[i + 1] === "|") {
      out += "|";
      i += 2;
      continue;
    }

    // Inline code (supports single or double backticks).
    if (text[i] === "`") {
      let tickLen = 1;
      while (text[i + tickLen] === "`") tickLen++;
      const delim = "`".repeat(tickLen);
      const end = text.indexOf(delim, i + tickLen);
      if (end !== -1) {
        let code = text.slice(i + tickLen, end);
        if (tickLen > 1 && code.startsWith(" ") && code.endsWith(" ") && code.length >= 2) {
          code = code.slice(1, -1);
        }
        code = code.replaceAll("\\|", "|");
        out += `#raw(${typstStr(code)})`;
        i = end + tickLen;
        continue;
      }
    }

    // Markdown link [label](url).
    if (text[i] === "[") {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          const renderedLabel = formatInlineTypst(label);
          if (/^https?:\/\//i.test(url)) {
            out += `#link(${typstStr(url)})[${renderedLabel}]`;
          } else {
            out += `#text(fill: accent)[${renderedLabel}]`;
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Strong emphasis **...**.
    if (text[i] === "*" && text[i + 1] === "*") {
      const end = text.indexOf("**", i + 2);
      if (end !== -1 && end > i + 2) {
        out += `#strong[${formatInlineTypst(text.slice(i + 2, end))}]`;
        i = end + 2;
        continue;
      }
    }

    // Emphasis *...* (only if closing * exists on same token stream and not surrounded by spaces).
    if (text[i] === "*" && text[i + 1] !== " " && text[i + 1] !== undefined) {
      const end = text.indexOf("*", i + 1);
      if (end !== -1 && text[end - 1] !== " " && !text.slice(i + 1, end).includes("`")) {
        out += `#emph[${formatInlineTypst(text.slice(i + 1, end))}]`;
        i = end + 1;
        continue;
      }
    }

    // Escape special character(s).
    const next = text[i + 1];
    if (text[i] === "/" && next === "/") {
      out += "\\/\\/";
      i += 2;
      continue;
    }
    if (text[i] === "/" && next === "*") {
      out += "\\/\\*";
      i += 2;
      continue;
    }
    if (text[i] === "*" && next === "/") {
      out += "\\*\\/";
      i += 2;
      continue;
    }
    out += escapeTypstText(text[i]);
    i++;
  }

  return out;
}

function findMatchingBracket(s: string, start: number): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "`") {
      const end = s.indexOf("`", i + 1);
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    if (s[i] === "[") depth++;
    else if (s[i] === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "\\|";
      i++;
      continue;
    }
    if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += trimmed[i];
  }
  cells.push(cur.trim());
  return cells;
}

function tableColumnsFor(headers: string[]): string {
  const n = headers.length;
  const hLower = headers.map((h) => h.toLowerCase());
  if (n === 2) return "(1.4fr, 2.6fr)";
  if (n === 3) {
    if (hLower[0].includes("limit") || hLower[0].includes("rule")) return "(1.2fr, 1.3fr, 2.5fr)";
    return "(1.2fr, 1.3fr, 2.5fr)";
  }
  if (n === 4) {
    if (hLower[0].includes("function") || hLower[0].includes("export")) return "(1.55fr, 1.4fr, 0.85fr, 2.2fr)";
    if (hLower[0].includes("item")) return "(1.35fr, 1.15fr, 0.8fr, 2.0fr)";
    return "(1.1fr, 1.2fr, 0.9fr, 2.1fr)";
  }
  if (n === 5) {
    return "(1.45fr, 1.35fr, 0.8fr, 0.75fr, 1.85fr)";
  }
  return `(${Array(n).fill("1fr").join(", ")})`;
}

function mapCodeLang(lang: string): string | null {
  switch (lang.toLowerCase()) {
    case "puls":
    case "pulsarscript":
    case "js":
    case "javascript":
      return "js";
    case "ts":
    case "typescript":
      return "ts";
    case "go":
    case "golang":
      return "go";
    case "json":
      return "json";
    case "bash":
    case "sh":
    case "shell":
      return "bash";
    default:
      return null;
  }
}

function convertMarkdownToTypst(md: string, headingShift = 0): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  // Skip the first top-level `# Title` (rendered by the cover block).
  if (lines[0]?.startsWith("# ")) {
    i = 1;
    while (i < lines.length && lines[i].trim() === "") i++;
  }

  while (i < lines.length) {
    const line = lines[i];

    // Blank line.
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block (including indented fences).
    const fenceMatch = /^(\s*)(`{3,})(.*)$/.exec(line);
    if (fenceMatch) {
      const leadIndent = fenceMatch[1].length;
      const fence = fenceMatch[2];
      const lang = mapCodeLang(fenceMatch[3].trim());
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith(fence)) {
        const rawLine = lines[i];
        codeLines.push(leadIndent > 0 && rawLine.startsWith(" ".repeat(leadIndent)) ? rawLine.slice(leadIndent) : rawLine);
        i++;
      }
      if (i < lines.length) i++;
      const codeStr = typstStr(codeLines.join("\n"));
      if (lang) {
        out.push(`#raw(${codeStr}, lang: ${typstStr(lang)}, block: true)`);
      } else {
        out.push(`#raw(${codeStr}, block: true)`);
      }
      out.push("");
      continue;
    }

    // Horizontal rule (skip inside Typst or emit subtle spacer/rule).
    if (/^---+$/.test(line.trim())) {
      out.push("#v(4pt)");
      out.push("");
      i++;
      continue;
    }

    // Heading.
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hMatch) {
      const mdLevel = hMatch[1].length;
      // Map ## -> 1 (=), ### -> 2 (==), #### -> 3 (===) plus optional shift for handbook.
      const typstLevel = Math.max(1, Math.min(4, mdLevel - 1 + headingShift));
      const eqs = "=".repeat(typstLevel);
      out.push(`${eqs} ${formatInlineTypst(hMatch[2].trim())}`);
      out.push("");
      i++;
      continue;
    }

    // Table.
    if (
      /^\|.*\|$/.test(line.trim()) &&
      i + 1 < lines.length &&
      /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        const r = splitTableRow(lines[i]);
        while (r.length < headers.length) r.push("");
        rows.push(r.slice(0, headers.length));
        i++;
      }
      const cols = tableColumnsFor(headers);
      const headerArg = headers.map((h) => `[${formatInlineTypst(h)}]`).join(", ");
      const cellArgs = rows
        .flatMap((r) => r.map((c) => `  [${formatInlineTypst(c)}],`))
        .join("\n");
      out.push(`#doc-table(\n  columns: ${cols},\n  headers: (${headerArg}),\n${cellArgs}\n)`);
      out.push("");
      continue;
    }

    // Blockquote.
    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`#callout[${formatInlineTypst(quoteLines.join(" "))}]`);
      out.push("");
      continue;
    }

    // Lists (unordered & ordered, preserving nested bullets).
    if (/^(\s*)(?:[-*]|\d+\.)\s+/.test(line)) {
      while (i < lines.length) {
        const cur = lines[i];
        if (cur.trim() === "") {
          i++;
          break;
        }
        if (/^\s*`{3,}/.test(cur)) {
          break;
        }
        const lm = /^(\s*)([-*]|\d+\.)\s+(.+)$/.exec(cur);
        if (!lm) {
          // Continuation line belonging to the previous list item.
          out.push(`  ${formatInlineTypst(cur.trim())}`);
          i++;
          continue;
        }
        const indentSpaces = lm[1].length;
        const itemText = formatInlineTypst(lm[3].trim());
        if (/^\d+\./.test(lm[2])) {
          const num = parseInt(lm[2], 10);
          out.push(`${" ".repeat(indentSpaces)}#enum.item(${num})[${itemText}]`);
        } else {
          out.push(`${" ".repeat(indentSpaces)}- ${itemText}`);
        }
        i++;
      }
      out.push("");
      continue;
    }

    // Paragraph (join consecutive lines until blank or block starter).
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        cur.trim() === "" ||
        cur.startsWith("```") ||
        /^#{1,6}\s+/.test(cur) ||
        /^---+$/.test(cur.trim()) ||
        cur.trim().startsWith(">") ||
        /^\|.*\|$/.test(cur.trim()) ||
        /^(\s*)(?:[-*]|\d+\.)\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur.trim());
      i++;
    }
    if (paraLines.length > 0) {
      out.push(formatInlineTypst(paraLines.join(" ")));
      out.push("");
    }
  }

  return out.join("\n").trim() + "\n";
}

function runTypstCompile(typPath: string, pdfPath: string) {
  const res = Bun.spawnSync(["/opt/homebrew/bin/typst", "compile", typPath, pdfPath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = new TextDecoder().decode(res.stderr).trim();
  if (res.exitCode !== 0) {
    throw new Error(`typst compile failed for ${typPath}:\n${stderr}`);
  }
  if (stderr) {
    console.warn(`typst warning for ${typPath}:\n${stderr}`);
  }
}

const root = resolve(import.meta.dir, "..");
const typstDir = join(root, "docs", "typst");
const pdfDir = join(root, "docs", "pdf");
mkdirSync(typstDir, { recursive: true });
mkdirSync(pdfDir, { recursive: true });

if (!existsSync(join(typstDir, "template.typ"))) {
  throw new Error("Missing docs/typst/template.typ");
}

const handbookParts: string[] = [];

for (const doc of DOCS) {
  const md = readFileSync(join(root, doc.mdFile), "utf8");
  const standaloneBody = convertMarkdownToTypst(md, 0);
  const typSource = [
    `#import "template.typ": pulsar-doc, callout, doc-table, accent`,
    ``,
    `#show: pulsar-doc.with(`,
    `  title: ${typstStr(doc.title)},`,
    `  subtitle: ${typstStr(doc.subtitle)},`,
    `  category: ${typstStr(doc.category)},`,
    `  outline-depth: 2,`,
    `)`,
    ``,
    standaloneBody,
  ].join("\n");

  const typPath = join(typstDir, `${doc.id}.typ`);
  const pdfPath = join(pdfDir, `${doc.id}.pdf`);
  writeFileSync(typPath, typSource, "utf8");
  runTypstCompile(typPath, pdfPath);
  const sizeKb = (Bun.file(pdfPath).size / 1024).toFixed(1);
  console.log(`Built docs/pdf/${doc.id}.pdf (${sizeKb} KiB)`);

  // Collect shifted body for the combined handbook.
  const handbookBody = convertMarkdownToTypst(md, 1);
  handbookParts.push(
    [
      `#part-divider(label: ${typstStr(doc.partLabel)}, title: ${typstStr(doc.title)}, subtitle: ${typstStr(doc.subtitle)})`,
      `= ${escapeTypstText(doc.partLabel + ": " + doc.title)}`,
      ``,
      handbookBody,
    ].join("\n"),
  );
}

// Build combined handbook PDF.
const handbookTyp = [
  `#import "template.typ": pulsar-doc, callout, doc-table, part-divider, accent`,
  ``,
  `#show: pulsar-doc.with(`,
  `  title: "PulsarScript Handbook",`,
  `  subtitle: "Complete guide, language reference, standard library, tooling, and migration documentation for PulsarScript v1.4.",`,
  `  category: "COMPLETE HANDBOOK",`,
  `  outline-depth: 2,`,
  `)`,
  ``,
  handbookParts.join("\n\n"),
].join("\n");

const handbookTypPath = join(typstDir, "pulsarscript-handbook.typ");
const handbookPdfPath = join(pdfDir, "pulsarscript-handbook.pdf");
writeFileSync(handbookTypPath, handbookTyp, "utf8");
runTypstCompile(handbookTypPath, handbookPdfPath);
const handbookKb = (Bun.file(handbookPdfPath).size / 1024).toFixed(1);
console.log(`Built docs/pdf/pulsarscript-handbook.pdf (${handbookKb} KiB)`);
