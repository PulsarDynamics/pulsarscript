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
	} {
		if !strings.Contains(decomp, want) {
			t.Errorf("FormatDecomp output missing %q:\n%s", want, decomp)
		}
	}
}
