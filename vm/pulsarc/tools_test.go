package pulsarc_test

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/PulsarDynamics/pulsarscript/vm/pulsarc"
)

func TestFormatTool(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	raw := "// header\nfunction   demo(a,b){\nvar x=a+b; // trailing\nvar y=-(-5);\nreturn x+y;\n}\n"
	res, err := c.FormatSource(raw, "demo.puls")
	if err != nil {
		t.Fatalf("FormatSource failed: %v", err)
	}
	if !res.OK {
		t.Fatalf("expected OK format, got %v", res.FormattedErrors)
	}
	expected := "// header\nfunction demo(a, b) {\n  var x = a + b; // trailing\n  var y = -(-5);\n  return x + y;\n}\n"
	if res.Formatted != expected {
		t.Fatalf("unexpected format:\nGOT:\n%s\nWANT:\n%s", res.Formatted, expected)
	}

	// Idempotency
	res2, err := c.FormatSource(res.Formatted, "demo.puls")
	if err != nil || !res2.OK || res2.Formatted != res.Formatted {
		t.Fatalf("formatter is not idempotent: ok=%v err=%v", res2.OK, err)
	}

	// Parse error formatting
	bad, err := c.FormatSource("var x = ;", "bad.puls")
	if err != nil {
		t.Fatalf("FormatSource bad failed: %v", err)
	}
	if bad.OK || len(bad.FormattedErrors) == 0 || !strings.Contains(bad.FormattedErrors[0], "bad.puls") {
		t.Fatalf("expected parse error referencing bad.puls, got %+v", bad)
	}
}

func TestLintAndManifestValidator(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	// Test lint rules
	src := `function pair(a, b) {
  var shadowTarget = 1;
  {
    var shadowTarget = 2;
    print(shadowTarget);
  }
  return a + b;
  print("unreachable");
}
var deadVar = 1;
print(pair(1));
print(len(1, 2));
unknownCall();
`
	diags, err := c.LintSource(src, pulsarc.LintRequest{FilePath: "sample.puls"})
	if err != nil {
		t.Fatalf("LintSource failed: %v", err)
	}
	rules := map[string]int{}
	for _, d := range diags {
		rules[d.Rule]++
	}
	for _, want := range []string{"no-shadow", "unreachable-code", "no-unused-vars", "wrong-arity", "no-unknown-host-call"} {
		if rules[want] == 0 {
			t.Fatalf("expected lint rule %q in diagnostics %+v", want, diags)
		}
	}

	// Test capability check with manifest
	diagsCap, err := c.LintSource(`fsWrite("a.txt", "hi");`, pulsarc.LintRequest{
		HasManifest: true,
		Manifest: map[string]interface{}{
			"permissions": map[string]interface{}{"scopes": []string{"fs.read"}},
		},
	})
	if err != nil {
		t.Fatalf("LintSource cap failed: %v", err)
	}
	if len(diagsCap) != 1 || diagsCap[0].Rule != "missing-capability" {
		t.Fatalf("expected single missing-capability diagnostic, got %+v", diagsCap)
	}

	// Test manifest fixtures
	fixtureDir := filepath.Join("..", "..", "contracts", "fixtures", "manifest")
	entries, err := os.ReadDir(fixtureDir)
	if err != nil {
		t.Fatalf("failed to read manifest fixtures: %v", err)
	}
	if len(entries) == 0 {
		t.Fatal("expected manifest fixtures")
	}
	for _, ent := range entries {
		if !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(fixtureDir, ent.Name()))
		if err != nil {
			t.Fatal(err)
		}
		var parsed interface{}
		if err := json.Unmarshal(data, &parsed); err != nil {
			t.Fatal(err)
		}
		res, err := c.ValidateManifest(parsed)
		if err != nil {
			t.Fatalf("ValidateManifest(%s) error: %v", ent.Name(), err)
		}
		wantValid := strings.HasPrefix(ent.Name(), "valid-")
		if res.Valid != wantValid {
			t.Fatalf("ValidateManifest(%s): got valid=%v errors=%v, want valid=%v", ent.Name(), res.Valid, res.Errors, wantValid)
		}
	}
}

func TestLSPServerEndToEnd(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	dir := t.TempDir()
	manifestPath := filepath.Join(dir, "AppManifest.json")
	utilPath := filepath.Join(dir, "util.puls")
	mainPath := filepath.Join(dir, "main.puls")

	if err := os.WriteFile(manifestPath, []byte(`{
  "id": "com.example.lsp",
  "name": "LSP Test",
  "version": "1.0.0",
  "ui": { "entry": "ui/index.html" },
  "permissions": { "scopes": ["fs.read"] }
}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(utilPath, []byte("export function scale(n) {\n  return n * 2;\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	mainSrc := "import { scale as mulScale } from \"./util.puls\";\nvar dead = 1;\nkvSet(\"k\", mulScale(2));\n"
	if err := os.WriteFile(mainPath, []byte(mainSrc), 0644); err != nil {
		t.Fatal(err)
	}

	mainURI := "file://" + filepath.ToSlash(mainPath)
	utilURI := "file://" + filepath.ToSlash(utilPath)

	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	doneCh := make(chan int, 1)
	go func() {
		doneCh <- pulsarc.ServeLSP(c, inR, outW)
		_ = outW.Close()
	}()

	br := bufio.NewReader(outR)
	send := func(msg interface{}) {
		if err := pulsarc.WriteLspMessage(inW, msg); err != nil {
			t.Fatalf("WriteLspMessage failed: %v", err)
		}
	}
	recv := func() map[string]interface{} {
		msg, err := pulsarc.ReadLspMessage(br)
		if err != nil {
			t.Fatalf("ReadLspMessage failed: %v", err)
		}
		return msg
	}

	// initialize
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "initialize",
		"params": map[string]interface{}{
			"initializationOptions": map[string]interface{}{"manifestPath": manifestPath},
		},
	})
	initResp := recv()
	info := initResp["result"].(map[string]interface{})["serverInfo"].(map[string]interface{})
	if info["name"] != "pulsarscript-lsp" {
		t.Fatalf("unexpected serverInfo: %+v", info)
	}

	// didOpen -> publishDiagnostics
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"method":  "textDocument/didOpen",
		"params": map[string]interface{}{
			"textDocument": map[string]interface{}{
				"uri":        mainURI,
				"languageId": "pulsarscript",
				"version":    1,
				"text":       mainSrc,
			},
		},
	})
	diagNotif := recv()
	diags := diagNotif["params"].(map[string]interface{})["diagnostics"].([]interface{})
	var capDiag map[string]interface{}
	var unusedDiag map[string]interface{}
	for _, raw := range diags {
		dm := raw.(map[string]interface{})
		if dm["code"] == "missing-capability" {
			capDiag = dm
		}
		if dm["code"] == "no-unused-vars" {
			unusedDiag = dm
		}
	}
	if capDiag == nil || unusedDiag == nil {
		t.Fatalf("expected missing-capability and no-unused-vars diagnostics, got %+v", diags)
	}

	// completion
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "textDocument/completion",
		"params": map[string]interface{}{
			"textDocument": map[string]interface{}{"uri": mainURI},
			"position":     map[string]interface{}{"line": 2, "character": 0},
		},
	})
	compResp := recv()
	items := compResp["result"].(map[string]interface{})["items"].([]interface{})
	if len(items) < 100 {
		t.Fatalf("expected >= 100 completion items, got %d", len(items))
	}

	// hover on imported symbol `mulScale`
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      3,
		"method":  "textDocument/hover",
		"params": map[string]interface{}{
			"textDocument": map[string]interface{}{"uri": mainURI},
			"position":     map[string]interface{}{"line": 2, "character": 14},
		},
	})
	hoverResp := recv()
	hoverVal := hoverResp["result"].(map[string]interface{})["contents"].(map[string]interface{})["value"].(string)
	if !strings.Contains(hoverVal, "function scale(n)") {
		t.Fatalf("unexpected hover content: %q", hoverVal)
	}

	// cross-file definition on `mulScale`
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      4,
		"method":  "textDocument/definition",
		"params": map[string]interface{}{
			"textDocument": map[string]interface{}{"uri": mainURI},
			"position":     map[string]interface{}{"line": 2, "character": 14},
		},
	})
	defResp := recv()
	defURI := defResp["result"].(map[string]interface{})["uri"].(string)
	if defURI != utilURI {
		t.Fatalf("expected definition URI %s, got %s", utilURI, defURI)
	}

	// codeAction for missing-capability
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      5,
		"method":  "textDocument/codeAction",
		"params": map[string]interface{}{
			"textDocument": map[string]interface{}{"uri": mainURI},
			"range":        capDiag["range"],
			"context":      map[string]interface{}{"diagnostics": []interface{}{capDiag}},
		},
	})
	actionResp := recv()
	actions := actionResp["result"].([]interface{})
	if len(actions) != 1 || !strings.Contains(actions[0].(map[string]interface{})["title"].(string), "Add 'kv' capability") {
		t.Fatalf("unexpected codeAction response: %+v", actions)
	}

	// formatting
	send(map[string]interface{}{
		"jsonrpc": "2.0",
		"id":      6,
		"method":  "textDocument/formatting",
		"params":  map[string]interface{}{"textDocument": map[string]interface{}{"uri": mainURI}},
	})
	_ = recv()

	// shutdown + exit
	send(map[string]interface{}{"jsonrpc": "2.0", "id": 7, "method": "shutdown"})
	_ = recv()
	send(map[string]interface{}{"jsonrpc": "2.0", "method": "exit"})
	_ = inW.Close()

	if code := <-doneCh; code != 0 {
		t.Fatalf("expected exit code 0, got %d", code)
	}
}

func TestREPLSession(t *testing.T) {
	c, err := pulsarc.New()
	if err != nil {
		t.Fatalf("pulsarc.New failed: %v", err)
	}

	input := strings.Join([]string{
		"var x = 10;",
		"print(x);",
		"function double(n) { return n * 2; }",
		"print(double(21));",
		"var bad = ;",
		"print(double(x));",
		".history",
		".reset",
		"print(x);",
		".multiline",
		"var m = 3;",
		"print(m + 4);",
		"",
		".exit",
	}, "\n") + "\n"

	var out bytes.Buffer
	var errOut bytes.Buffer
	if err := pulsarc.RunREPL(c, strings.NewReader(input), &out, &errOut, false); err != nil {
		t.Fatalf("RunREPL failed: %v", err)
	}
	stdout := out.String()
	stderr := errOut.String()

	for _, want := range []string{"10\n", "42\n", "20\n", "History:", "Interpreter reset", "7\n", "Goodbye!"} {
		if !strings.Contains(stdout, want) {
			t.Fatalf("expected %q in REPL stdout, got:\n%s\nstderr:\n%s", want, stdout, stderr)
		}
	}
	if !strings.Contains(stderr, "Parse Error") || !strings.Contains(stderr, "Variable is not defined.") {
		t.Fatalf("expected Parse Error and Variable is not defined. in REPL stderr, got:\n%s", stderr)
	}
}
