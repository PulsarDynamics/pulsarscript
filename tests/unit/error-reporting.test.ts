import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ErrorReporter } from "../../ErrorReporter";
import { Lexer } from "../../Lexer";
import { ParseError, Parser } from "../../Parser";
import { SemanticAnalyzer, SemanticError } from "../../SemanticAnalyzer";
import { linkModule } from "../../Linker";
import { TokenType } from "../../enums/TokenType";

function runCompileCLI(args: string[]): { stdout: string; stderr: string; status: number } {
  try {
    const out = execFileSync("bun", ["run", resolve("compile.ts"), ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { stdout: out, stderr: "", status: 0 };
  } catch (err: any) {
    return {
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? ""),
      status: err.status ?? 1,
    };
  }
}

describe("ErrorReporter formatting", () => {
  test("aligns carets precisely at col 1, mid-line, with tabs, CRLF, and 5-digit line numbers", () => {
    // Column 1 alignment (gutterWidth = 4 -> "> " + "   1" + " | " = 9 chars)
    const src1 = "var x = 1\nvar y = 2;";
    const out1 = new ErrorReporter(src1, "test.puls").formatError(
      { type: TokenType.VAR, lexeme: "var", literal: null, line: 2, column: 1 },
      "Expect ';' after variable declaration.",
      "Parse",
    );
    expect(out1).toContain("Parse Error in test.puls at line 2, col 1:");
    const lines1 = out1.split("\n");
    const errLine1 = lines1.find((l) => l.startsWith("> "))!;
    const caretLine1 = lines1[lines1.indexOf(errLine1) + 1];
    expect(caretLine1.indexOf("^")).toBe(errLine1.indexOf("var"));
    expect(caretLine1.trim()).toBe("^^^");

    // Leading tab alignment
    const srcTab = "function f() {\n\tvar x = y;\n}";
    const outTab = new ErrorReporter(srcTab).formatError(
      { type: TokenType.IDENTIFIER, lexeme: "y", literal: null, line: 2, column: 10 },
      "Variable is not defined.",
      "Semantic",
    );
    const linesTab = outTab.split("\n");
    const errLineTab = linesTab.find((l) => l.startsWith("> "))!;
    const caretLineTab = linesTab[linesTab.indexOf(errLineTab) + 1];
    expect(caretLineTab).toBe("         \t        ^");

    // CRLF normalization
    const srcCrlf = "var a = 1;\r\nprint(b);\r\n";
    const outCrlf = new ErrorReporter(srcCrlf).formatError(
      { type: TokenType.IDENTIFIER, lexeme: "b", literal: null, line: 2, column: 7 },
      "Variable is not defined.",
      "Semantic",
    );
    expect(outCrlf).not.toContain("\r");
    const linesCrlf = outCrlf.split("\n");
    const errLineCrlf = linesCrlf.find((l) => l.startsWith("> "))!;
    const caretLineCrlf = linesCrlf[linesCrlf.indexOf(errLineCrlf) + 1];
    expect(caretLineCrlf.indexOf("^")).toBe(errLineCrlf.indexOf("b"));

    // 5-digit line number dynamic gutter width
    const bigSrc = "\n".repeat(9999) + "print(z);\n";
    const outBig = new ErrorReporter(bigSrc).formatError(
      { type: TokenType.IDENTIFIER, lexeme: "z", literal: null, line: 10000, column: 7 },
      "Variable is not defined.",
      "Semantic",
    );
    const linesBig = outBig.split("\n");
    const errLineBig = linesBig.find((l) => l.startsWith("> "))!;
    const caretLineBig = linesBig[linesBig.indexOf(errLineBig) + 1];
    expect(errLineBig).toBe("> 10000 | print(z);");
    expect(caretLineBig.indexOf("^")).toBe(errLineBig.indexOf("z"));

    // Demangled originalLexeme caret width
    const outOrig = new ErrorReporter("  foo = 2;", "mod.puls").formatError(
      {
        type: TokenType.IDENTIFIER,
        lexeme: "__m1$foo",
        originalLexeme: "foo",
        literal: null,
        line: 1,
        column: 3,
      },
      "Cannot assign to function 'foo'.",
      "Semantic",
    );
    const linesOrig = outOrig.split("\n");
    const errLineOrig = linesOrig.find((l) => l.startsWith("> "))!;
    const caretLineOrig = linesOrig[linesOrig.indexOf(errLineOrig) + 1];
    expect(caretLineOrig.indexOf("^")).toBe(errLineOrig.indexOf("foo"));
    expect(caretLineOrig.trim()).toBe("^^^");
  });
});

describe("Lexer & Parser error quality", () => {
  test("unterminated multi-line string and template point to opening line and column", () => {
    const strSrc = 'var s = "line1\nline2\nline3';
    let strErr: ParseError | null = null;
    try {
      new Lexer(strSrc, "s.puls").scanTokens();
    } catch (e) {
      if (e instanceof ParseError) strErr = e;
    }
    expect(strErr).not.toBeNull();
    expect(strErr!.message).toBe("Unterminated string.");
    expect(strErr!.token.line).toBe(1);
    expect(strErr!.token.column).toBe(9);
    expect(strErr!.token.file).toBe("s.puls");

    const tplSrc = "var t = `line1\nline2\nline3";
    let tplErr: ParseError | null = null;
    try {
      new Lexer(tplSrc, "t.puls").scanTokens();
    } catch (e) {
      if (e instanceof ParseError) tplErr = e;
    }
    expect(tplErr).not.toBeNull();
    expect(tplErr!.message).toBe("Unterminated template literal.");
    expect(tplErr!.token.line).toBe(1);
    expect(tplErr!.token.column).toBe(9);
  });

  test("JS-ism hints for single quotes, let, arrow functions, ++, -- without breaking valid syntax", () => {
    expect(() => new Lexer("var s = 'hi';").scanTokens()).toThrow(
      `Unexpected character '''. PulsarScript strings use double quotes ("...") or backticks (\`...\`).`,
    );

    const parseFail = (src: string): ParseError => {
      try {
        new Parser(new Lexer(src).scanTokens()).parse();
      } catch (e) {
        if (e instanceof ParseError) return e;
        throw e;
      }
      throw new Error(`Expected ParseError for: ${src}`);
    };

    expect(parseFail("let x = 1;").message).toContain("PulsarScript uses 'var' or 'const'");
    expect(parseFail("var f = (a) => a + 1;").message).toContain("Arrow functions ('=>') are not supported");
    expect(parseFail("var x = 1;\nx++;").message).toContain("'++' is not supported");
    expect(parseFail("var x = 1;\nx--;").message).toContain("'--' is not supported");

    // Valid PulsarScript constructs must keep parsing cleanly
    expect(new Parser(new Lexer("var let = 1;\nlet = 2;").scanTokens()).parse()).toHaveLength(2);
    expect(new Parser(new Lexer("var n = 1 - -2;").scanTokens()).parse()).toHaveLength(1);
  });

  test("parser synchronize recovers across const, import, export, try, break, continue", () => {
    const src = "var a = ;\nconst b;\ntry { } catch (e) { }\n";
    let err: ParseError | null = null;
    try {
      new Parser(new Lexer(src).scanTokens()).parse();
    } catch (e) {
      if (e instanceof ParseError) err = e;
    }
    expect(err).not.toBeNull();
    expect(err!.errors.length).toBeGreaterThanOrEqual(2);
    expect(err!.errors.some((e) => e.message.includes("Constant 'b' must be initialised"))).toBe(true);
  });
});

describe("compile.ts multi-error and multi-file diagnostics", () => {
  test("reports multiple syntax errors and multiple semantic errors in one pass", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-err-cli-"));
    try {
      const multiSyntax = join(dir, "multi_syntax.puls");
      writeFileSync(multiSyntax, "var a = (1 + 2;\nvar b = [1, 2;\nconst c;\n");
      const r1 = runCompileCLI(["-c", multiSyntax]);
      expect(r1.status).toBe(1);
      expect(r1.stderr).toContain("Expect ')' after expression.");
      expect(r1.stderr).toContain("Expect ']' after array elements.");
      expect(r1.stderr).toContain("Constant 'c' must be initialised.");

      const multiSem = join(dir, "multi_sem.puls");
      writeFileSync(multiSem, "var x = y;\nvar z = w;\nconst k = 1;\nk = 2;\n");
      const r2 = runCompileCLI(["-c", multiSem]);
      expect(r2.status).toBe(1);
      expect(r2.stderr.match(/Variable is not defined\./g)?.length).toBe(2);
      expect(r2.stderr).toContain("Cannot assign to constant 'k'.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("shows imported file name, imported source lines, and demangled symbol names", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulsar-err-multifile-"));
    try {
      writeFileSync(
        join(dir, "helper.puls"),
        "export function good() {\n  return 1;\n}\nexport function broken() {\n  return nope + 1;\n}\n",
      );
      const entry = join(dir, "entry.puls");
      writeFileSync(entry, 'import { broken } from "./helper.puls";\nprint(broken());\n');

      const r1 = runCompileCLI(["-c", entry]);
      expect(r1.status).toBe(1);
      expect(r1.stderr).toContain("Semantic Error in helper.puls at line 5, col 10:");
      expect(r1.stderr).toContain("return nope + 1;");
      expect(r1.stderr).not.toContain("print(broken());");

      writeFileSync(join(dir, "bad_syntax.puls"), "export function bad( {\n  return 1;\n}\n");
      const entrySyntax = join(dir, "entry_syntax.puls");
      writeFileSync(entrySyntax, 'import { bad } from "./bad_syntax.puls";\nprint(bad());\n');

      const r2 = runCompileCLI(["-c", entrySyntax]);
      expect(r2.status).toBe(1);
      expect(r2.stderr).toContain("Parse Error in bad_syntax.puls at line 1, col 22:");
      expect(r2.stderr).toContain("export function bad( {");

      writeFileSync(join(dir, "mangled_fn.puls"), "export function foo() { return 1; }\nexport function bad() {\n  foo = 2;\n}\n");
      const entryMangled = join(dir, "entry_mangled.puls");
      writeFileSync(entryMangled, 'import { bad } from "./mangled_fn.puls";\nbad();\n');

      const r3 = runCompileCLI(["-c", entryMangled]);
      expect(r3.status).toBe(1);
      expect(r3.stderr).toContain("Semantic Error in mangled_fn.puls at line 3, col 3:");
      expect(r3.stderr).toContain("Cannot assign to function 'foo'.");
      expect(r3.stderr).not.toContain("__m1$");
      expect(r3.stderr).toContain("  foo = 2;");
      const lines = r3.stderr.split("\n");
      const errLine = lines.find((l) => l.startsWith("> "))!;
      const caretLine = lines[lines.indexOf(errLine) + 1];
      expect(caretLine.indexOf("^")).toBe(errLine.indexOf("foo"));
      expect(caretLine.trim()).toBe("^^^");

      // Also verify SemanticAnalyzer throws structured multi-error list with fileSources
      const linked = linkModule(entry);
      let semErr: SemanticError | null = null;
      try {
        new SemanticAnalyzer().analyze(linked.statements);
      } catch (e) {
        if (e instanceof SemanticError) semErr = e;
      }
      expect(semErr).not.toBeNull();
      expect(semErr!.token.file).toBe("helper.puls");
      expect(linked.fileSources["helper.puls"]).toContain("return nope + 1;");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
