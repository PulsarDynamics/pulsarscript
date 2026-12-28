package vm

import (
	"strings"
	"testing"
)

func TestDisassembleStructuredAndFormatDecomp(t *testing.T) {
	src := strings.Join([]string{
		`function formatResult(v) {`,
		`  if (v == 4) {`,
		`    return 69;`,
		`  }`,
		`  return v;`,
		`}`,
		`function calc(a, b) {`,
		`  return formatResult(a + b);`,
		`}`,
		`registerHandler("calc", calc);`,
	}, "\n")

	mod := compileDebugModule(t, src)
	d := DisassembleStructured(mod)

	if len(d.Constants) == 0 {
		t.Fatal("expected constants in disassembly")
	}
	if len(d.Functions) < 2 {
		t.Fatalf("expected at least 2 functions, got %d", len(d.Functions))
	}
	if len(d.Instructions) == 0 || d.Listing == "" {
		t.Fatal("expected instructions and text listing")
	}

	var fmtFn *DisasmFunction
	for i := range d.Functions {
		if d.Functions[i].Name == "formatResult" {
			fmtFn = &d.Functions[i]
			break
		}
	}
	if fmtFn == nil {
		t.Fatalf("formatResult missing from disassembly functions: %+v", d.Functions)
	}
	if fmtFn.Arity != 1 || fmtFn.EndAddress <= fmtFn.Address {
		t.Fatalf("unexpected formatResult bounds/arity: %+v", fmtFn)
	}
	if len(fmtFn.RetIPs) < 2 {
		t.Fatalf("expected at least 2 OpReturn IPs in formatResult, got %v", fmtFn.RetIPs)
	}
	for _, rip := range fmtFn.RetIPs {
		if rip < fmtFn.Address || rip >= fmtFn.EndAddress || byte(mod.Code[rip]) != OpReturn {
			t.Fatalf("invalid retIP %d for formatResult [%d,%d)", rip, fmtFn.Address, fmtFn.EndAddress)
		}
	}

	decomp := FormatDecomp(DecompMeta{
		AppID:          "CalcApp",
		Version:        "1.0.0",
		BytecodeSHA256: "abc123",
		Exports:        []string{"calc"},
	}, d)

	for _, want := range []string{
		"// @format pulsarscript-decomp/1",
		"// @app CalcApp",
		"// @version 1.0.0",
		"// @bytecodeHash sha256:abc123",
		"// @compiler ",
		"// @fn formatResult addr=",
		"retIPs=[",
		"exported=true",
		"fn formatResult(",
		"return ",
		"RETURN",
		"// @main",
		`registerHandler("calc", calc);`,
		"halt;",
	} {
		if !strings.Contains(decomp, want) {
			t.Errorf("FormatDecomp output missing %q:\n%s", want, decomp)
		}
	}

	// calc must not swallow trailing top-level registerHandler/halt.
	calcIdx := strings.Index(decomp, "fn calc(")
	mainIdx := strings.Index(decomp, "// @main")
	if calcIdx < 0 || mainIdx < 0 || mainIdx <= calcIdx {
		t.Fatalf("expected // @main after fn calc in decomp:\n%s", decomp)
	}
	calcBody := decomp[calcIdx:mainIdx]
	if strings.Contains(calcBody, "registerHandler") || strings.Contains(calcBody, "halt;") {
		t.Errorf("fn calc body leaked trailing top-level code:\n%s", calcBody)
	}
}

func TestFormatDecompPolish(t *testing.T) {
	src := strings.Join([]string{
		`function helper(x) {`,
		`  var acc = 0;`,
		`  if (x == 0 || x == 1) {`,
		`    return 1;`,
		`  }`,
		`  while (x > 0) {`,
		`    acc = acc + x;`,
		`    x = x - 1;`,
		`  }`,
		`  return acc;`,
		`}`,
		`function outer(a) {`,
		`  function inner(b) {`,
		`    return b + 1;`,
		`  }`,
		`  return inner(a);`,
		`}`,
		`registerHandler("helper", helper);`,
	}, "\n")

	mod := compileDebugModule(t, src)
	// Clear LocalNames to verify consistent arg0/local_N naming without debug symbols.
	for addr, fn := range mod.Functions {
		fn.LocalNames = nil
		mod.Functions[addr] = fn
	}

	d := DisassembleStructured(mod)
	decomp := FormatDecomp(DecompMeta{
		AppID:   "PolishApp",
		Version: "1.0.0",
	}, d)

	// Parameter slot 0 must be arg0 in both signature and body.
	helperStart := strings.Index(decomp, "fn helper(arg0)")
	outerStart := strings.Index(decomp, "fn outer(arg0)")
	if helperStart < 0 || outerStart < 0 || outerStart <= helperStart {
		t.Fatalf("expected fn helper(arg0) and fn outer(arg0):\n%s", decomp)
	}
	helperBody := decomp[helperStart:outerStart]

	for _, want := range []string{
		"if (arg0 != 0) goto L",
		"if (arg0 != 1) goto L",
		"if (arg0 <= 0) goto L",
		"L",
		"local_1 = 0;",
		"local_1 = local_1 + arg0;",
		"arg0 = arg0 - 1;",
		"// (unreachable implicit return)",
	} {
		if !strings.Contains(helperBody, want) {
			t.Errorf("helper body missing %q:\n%s", want, helperBody)
		}
	}

	for _, unwanted := range []string{
		"local_0",
		"  local_1;\n",
		"  arg0;\n",
		"!(!(!",
	} {
		if strings.Contains(helperBody, unwanted) {
			t.Errorf("helper body unexpectedly contains %q:\n%s", unwanted, helperBody)
		}
	}

	// Verify nested inner function bounds do not swallow outer's return and retIPs stay separate.
	var outerFn, innerFn *DisasmFunction
	for i := range d.Functions {
		switch d.Functions[i].Name {
		case "outer":
			outerFn = &d.Functions[i]
		case "inner":
			innerFn = &d.Functions[i]
		}
	}
	if outerFn == nil || innerFn == nil {
		t.Fatalf("expected outer and inner in functions: %+v", d.Functions)
	}
	if innerFn.Address <= outerFn.Address || innerFn.EndAddress >= outerFn.EndAddress {
		t.Fatalf("expected inner [%d,%d) strictly inside outer [%d,%d)",
			innerFn.Address, innerFn.EndAddress, outerFn.Address, outerFn.EndAddress)
	}
	for _, rip := range outerFn.RetIPs {
		if rip >= innerFn.Address && rip < innerFn.EndAddress {
			t.Errorf("outer.RetIPs %v incorrectly includes inner IP %d", outerFn.RetIPs, rip)
		}
	}

	// Verify // @main has registerHandler and trailing halt.
	mainStart := strings.Index(decomp, "// @main")
	if mainStart < 0 {
		t.Fatalf("expected // @main section:\n%s", decomp)
	}
	mainBody := decomp[mainStart:]
	if !strings.Contains(mainBody, `registerHandler("helper", helper);`) {
		t.Errorf("expected registerHandler in // @main:\n%s", mainBody)
	}
	// Ensure no `goto Lxxxx;` jumps directly to the next instruction created by a JUMP 0.
	if strings.Contains(decomp, "JUMP 0 ;") {
		lines := strings.Split(decomp, "\n")
		for i, line := range lines {
			if strings.Contains(line, "JUMP 0 ;") && i+1 < len(lines) && strings.HasPrefix(strings.TrimSpace(lines[i+1]), "goto L") {
				t.Errorf("JUMP 0 emitted fallthrough goto at line %d: %s -> %s", i, line, lines[i+1])
			}
		}
	}
}
