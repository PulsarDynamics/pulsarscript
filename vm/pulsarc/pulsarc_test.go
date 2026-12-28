package pulsarc_test

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/PulsarDynamics/pulsarscript/vm"
	"github.com/PulsarDynamics/pulsarscript/vm/pulsarc"
)

func runBytecode(t *testing.T, bytecodeJSON string) []string {
	t.Helper()
	mod, err := vm.LoadModule([]byte(bytecodeJSON))
	if err != nil {
		t.Fatalf("LoadModule failed: %v", err)
	}
	var prints []string
	v := vm.NewVM(mod, vm.HostCallbacks{
		Print: func(val vm.Value) {
			prints = append(prints, val.String())
		},
	})
	if err := v.Run(); err != nil {
		t.Fatalf("VM Run failed: %v", err)
	}
	return prints
}

func TestCompileAndRunSingleFile(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	src := `
function makeAdder(x) {
  return function(y) {
    return x + y;
  };
}
const add5 = makeAdder(5);
print(add5(37));
print(sqrt(16));
`
	res, err := c.CompileSource("<test>.puls", src, false, true, false)
	if err != nil {
		t.Fatalf("CompileSource failed: %v", err)
	}
	if !res.OK {
		t.Fatalf("expected OK compile, got stage=%s errs=%v", res.Stage, res.FormattedErrors)
	}
	if res.BytecodeJSON == "" {
		t.Fatal("expected non-empty BytecodeJSON")
	}

	prints := runBytecode(t, res.BytecodeJSON)
	if len(prints) != 2 || prints[0] != "42" || prints[1] != "4" {
		t.Fatalf("unexpected VM output: %v", prints)
	}
}

func TestCompileMultiFileAndStdlibDecorators(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	dir := t.TempDir()
	helperPath := filepath.Join(dir, "math_helper.puls")
	entryPath := filepath.Join(dir, "main.puls")

	helperSrc := `
export var calls = 0;
export function triple(n) {
  calls += 1;
  return n * 3;
}
`
	entrySrc := `
import { memoize } from "pulsar:decorators";
import { calls, triple } from "./math_helper.puls";

@memoize
function cachedTriple(x) {
  return triple(x);
}

print(cachedTriple(7));
print(cachedTriple(7));
print(calls);
`
	if err := os.WriteFile(helperPath, []byte(helperSrc), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entryPath, []byte(entrySrc), 0644); err != nil {
		t.Fatal(err)
	}

	res, err := c.CompileFile(entryPath, false, true, false)
	if err != nil {
		t.Fatalf("CompileFile failed: %v", err)
	}
	if !res.OK {
		t.Fatalf("expected OK compile, got stage=%s errs=%v", res.Stage, res.FormattedErrors)
	}

	prints := runBytecode(t, res.BytecodeJSON)
	if len(prints) != 3 || prints[0] != "21" || prints[1] != "21" || prints[2] != "1" {
		t.Fatalf("unexpected memoized multi-file output: %v", prints)
	}
}

func TestCompileDiagnostics(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	t.Run("parse error", func(t *testing.T) {
		res, err := c.CompileSource("<parse-err>.puls", "var x = ;", false, false, false)
		if err != nil {
			t.Fatalf("CompileSource failed: %v", err)
		}
		if res.OK || res.Stage != "parse" {
			t.Fatalf("expected parse failure, got ok=%v stage=%s", res.OK, res.Stage)
		}
		if len(res.FormattedErrors) == 0 || !strings.Contains(res.FormattedErrors[0], "Parse Error") {
			t.Fatalf("expected 'Parse Error' in formattedErrors, got %v", res.FormattedErrors)
		}
	})

	t.Run("semantic error", func(t *testing.T) {
		res, err := c.CompileSource("<sem-err>.puls", "print(unknownVar);", false, false, false)
		if err != nil {
			t.Fatalf("CompileSource failed: %v", err)
		}
		if res.OK || res.Stage != "semantic" {
			t.Fatalf("expected semantic failure, got ok=%v stage=%s", res.OK, res.Stage)
		}
		if len(res.FormattedErrors) == 0 || !strings.Contains(res.FormattedErrors[0], "Semantic Error") {
			t.Fatalf("expected 'Semantic Error' in formattedErrors, got %v", res.FormattedErrors)
		}
	})

	t.Run("deprecation warning", func(t *testing.T) {
		src := `
@deprecated("use newFn instead")
function oldFn() {
  return 1;
}
print(oldFn());
`
		res, err := c.CompileSource("<warn>.puls", src, false, false, false)
		if err != nil {
			t.Fatalf("CompileSource failed: %v", err)
		}
		if !res.OK {
			t.Fatalf("expected OK compile with warning, got %v", res.FormattedErrors)
		}
		if len(res.Warnings) == 0 {
			t.Fatal("expected at least one deprecation warning")
		}
	})

	t.Run("multi-file parse and semantic errors", func(t *testing.T) {
		dir := t.TempDir()
		helperPath := filepath.Join(dir, "helper.puls")
		entryPath := filepath.Join(dir, "entry.puls")

		helperSrc := "export function foo() {\n  return 1;\n}\nexport function broken() {\n  foo = 2;\n}\n"
		entrySrc := "import { broken } from \"./helper.puls\";\nprint(broken());\n"
		if err := os.WriteFile(helperPath, []byte(helperSrc), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(entryPath, []byte(entrySrc), 0644); err != nil {
			t.Fatal(err)
		}

		res, err := c.CompileFile(entryPath, true, false, false)
		if err != nil {
			t.Fatalf("CompileFile failed: %v", err)
		}
		if res.OK || res.Stage != "semantic" {
			t.Fatalf("expected semantic failure, got ok=%v stage=%s", res.OK, res.Stage)
		}
		if len(res.Errors) == 0 || res.Errors[0].File != "helper.puls" {
			t.Fatalf("expected diagnostic File=helper.puls, got %+v", res.Errors)
		}
		fe := strings.Join(res.FormattedErrors, "\n")
		if !strings.Contains(fe, "Semantic Error in helper.puls at line 5, col 3:") {
			t.Fatalf("expected header referencing helper.puls:5:3, got:\n%s", fe)
		}
		if !strings.Contains(fe, "Cannot assign to function 'foo'.") || strings.Contains(fe, "__m1$") {
			t.Fatalf("expected demangled function name without __m1$, got:\n%s", fe)
		}
		if !strings.Contains(fe, "  foo = 2;") {
			t.Fatalf("expected helper.puls source line, got:\n%s", fe)
		}

		badPath := filepath.Join(dir, "bad.puls")
		entryBadPath := filepath.Join(dir, "entry_bad.puls")
		if err := os.WriteFile(badPath, []byte("export function bad( {\n  return 1;\n}\n"), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(entryBadPath, []byte("import { bad } from \"./bad.puls\";\nprint(bad());\n"), 0644); err != nil {
			t.Fatal(err)
		}

		resBad, err := c.CompileFile(entryBadPath, true, false, false)
		if err != nil {
			t.Fatalf("CompileFile bad failed: %v", err)
		}
		if resBad.OK || resBad.Stage != "parse" {
			t.Fatalf("expected parse failure, got ok=%v stage=%s", resBad.OK, resBad.Stage)
		}
		if len(resBad.Errors) == 0 || resBad.Errors[0].File != "bad.puls" {
			t.Fatalf("expected diagnostic File=bad.puls, got %+v", resBad.Errors)
		}
		feBad := strings.Join(resBad.FormattedErrors, "\n")
		if !strings.Contains(feBad, "Parse Error in bad.puls at line 1, col 22:") || !strings.Contains(feBad, "export function bad( {") {
			t.Fatalf("expected bad.puls parse error snippet, got:\n%s", feBad)
		}
	})
}

func TestCompileConcurrent(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	const workers = 8
	var wg sync.WaitGroup
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		i := i
		go func() {
			defer wg.Done()
			res, err := c.CompileSource("<concurrent>.puls", "var n = 2 + 3;\nprint(n);", false, false, false)
			if err != nil {
				t.Errorf("worker %d compile error: %v", i, err)
				return
			}
			if !res.OK {
				t.Errorf("worker %d failed: %v", i, res.FormattedErrors)
				return
			}
			mod, err := vm.LoadModule([]byte(res.BytecodeJSON))
			if err != nil {
				t.Errorf("worker %d LoadModule failed: %v", i, err)
				return
			}
			if len(mod.Code) == 0 {
				t.Errorf("worker %d empty bytecode", i)
			}
		}()
	}
	wg.Wait()
}

func TestSelfCompileFixedPoint(t *testing.T) {
	compilerEntry := filepath.Join("..", "..", "compiler", "main.puls")
	if _, err := os.Stat(compilerEntry); err != nil {
		t.Fatalf("missing compiler entry %s: %v", compilerEntry, err)
	}

	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	res, err := c.CompileFile(compilerEntry, false, true, false)
	if err != nil {
		t.Fatalf("self-compilation failed: %v", err)
	}
	if !res.OK {
		t.Fatalf("self-compilation reported errors (%s): %v", res.Stage, res.FormattedErrors)
	}

	embedded := pulsarc.EmbeddedBundle()
	if !bytes.Equal([]byte(res.BytecodeJSON), embedded) {
		t.Fatalf("self-compilation output differs from embedded pulsarc.bundle.json (got %d bytes, embedded %d bytes); re-run 'bun run scripts/bootstrap.ts'", len(res.BytecodeJSON), len(embedded))
	}
}
