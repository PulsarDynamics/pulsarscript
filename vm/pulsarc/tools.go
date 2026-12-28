package pulsarc

import (
	"fmt"
	"path/filepath"
	"strings"

	"github.com/PulsarDynamics/pulsarscript/vm"
)

// FormatResult holds the output of FormatSource.
type FormatResult struct {
	OK              bool
	Formatted       string
	Errors          []Diagnostic
	FormattedErrors []string
}

// LintRequest configures a single lintSource invocation.
type LintRequest struct {
	FilePath     string
	ManifestPath string
	Manifest     map[string]interface{}
	HasManifest  bool
	RegistryJSON string
}

// LintDiagnostic represents a structured diagnostic returned by the self-hosted linter.
type LintDiagnostic struct {
	Rule      string `json:"rule"`
	Severity  string `json:"severity"`
	Message   string `json:"message"`
	Line      int    `json:"line"`
	Column    int    `json:"column"`
	EndColumn int    `json:"endColumn,omitempty"`
	File      string `json:"file,omitempty"`
}

// ManifestValidationResult holds the output of ValidateManifest.
type ManifestValidationResult struct {
	Valid  bool     `json:"valid"`
	Errors []string `json:"errors"`
}

func (c *Compiler) normalizeFSPath(p string) string {
	if p == "" || !c.useOSFS || strings.HasPrefix(p, "<") {
		return p
	}
	if abs, err := filepath.Abs(p); err == nil {
		return filepath.ToSlash(abs)
	}
	return filepath.ToSlash(p)
}

// FormatSource formats PulsarScript source code using the self-hosted formatter.
func (c *Compiler) FormatSource(source, filePath string) (FormatResult, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	var fpVal vm.Value
	if filePath != "" {
		fpVal = vm.String(filePath)
	} else {
		fpVal = vm.Nil()
	}

	resVal, err := c.v.DispatchHandler("formatSource", []vm.Value{vm.String(source), fpVal})
	if err != nil {
		return FormatResult{}, fmt.Errorf("pulsarc: formatSource VM error: %w", err)
	}

	m, ok := vm.ToInterface(resVal).(map[string]interface{})
	if !ok {
		return FormatResult{}, fmt.Errorf("pulsarc: unexpected formatSource return type %T", vm.ToInterface(resVal))
	}

	res := FormatResult{
		OK:        asBool(m["ok"]),
		Formatted: asString(m["formatted"]),
	}
	if errs, ok := m["errors"].([]interface{}); ok {
		res.Errors = make([]Diagnostic, 0, len(errs))
		for _, item := range errs {
			if em, ok := item.(map[string]interface{}); ok {
				res.Errors = append(res.Errors, Diagnostic{
					Kind:    asString(em["kind"]),
					File:    asString(em["file"]),
					Line:    asInt(em["line"]),
					Column:  asInt(em["column"]),
					Message: asString(em["message"]),
				})
			}
		}
	}
	if formatted, ok := m["formattedErrors"].([]interface{}); ok {
		res.FormattedErrors = make([]string, 0, len(formatted))
		for _, item := range formatted {
			if s, ok := item.(string); ok {
				res.FormattedErrors = append(res.FormattedErrors, s)
			}
		}
	}
	return res, nil
}

// LintSource lints PulsarScript source code using the self-hosted linter.
func (c *Compiler) LintSource(source string, req LintRequest) ([]LintDiagnostic, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	opts := map[string]interface{}{}
	if req.FilePath != "" {
		opts["filePath"] = c.normalizeFSPath(req.FilePath)
	}
	if req.ManifestPath != "" {
		opts["manifestPath"] = c.normalizeFSPath(req.ManifestPath)
	}
	if req.HasManifest {
		if req.Manifest == nil {
			opts["manifest"] = nil
		} else {
			opts["manifest"] = req.Manifest
		}
	}
	if req.RegistryJSON != "" {
		opts["registryJson"] = req.RegistryJSON
	}

	optsVal, err := vm.FromInterface(opts)
	if err != nil {
		return nil, fmt.Errorf("pulsarc: invalid lint options: %w", err)
	}

	resVal, err := c.v.DispatchHandler("lintSource", []vm.Value{vm.String(source), optsVal})
	if err != nil {
		return nil, fmt.Errorf("pulsarc: lintSource VM error: %w", err)
	}

	rawList, ok := vm.ToInterface(resVal).([]interface{})
	if !ok {
		return nil, fmt.Errorf("pulsarc: unexpected lintSource return type %T", vm.ToInterface(resVal))
	}

	out := make([]LintDiagnostic, 0, len(rawList))
	for _, item := range rawList {
		dm, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		fileStr := asString(dm["file"])
		if req.FilePath != "" && fileStr == c.normalizeFSPath(req.FilePath) {
			fileStr = req.FilePath
		}
		out = append(out, LintDiagnostic{
			Rule:      asString(dm["rule"]),
			Severity:  asString(dm["severity"]),
			Message:   asString(dm["message"]),
			Line:      asInt(dm["line"]),
			Column:    asInt(dm["column"]),
			EndColumn: asInt(dm["endColumn"]),
			File:      fileStr,
		})
	}
	return out, nil
}

// ValidateManifest validates a parsed AppManifest.json object against the contract schema.
func (c *Compiler) ValidateManifest(manifest interface{}) (ManifestValidationResult, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	val, err := vm.FromInterface(manifest)
	if err != nil {
		return ManifestValidationResult{}, fmt.Errorf("pulsarc: invalid manifest value: %w", err)
	}

	resVal, err := c.v.DispatchHandler("validateManifest", []vm.Value{val})
	if err != nil {
		return ManifestValidationResult{}, fmt.Errorf("pulsarc: validateManifest VM error: %w", err)
	}

	m, ok := vm.ToInterface(resVal).(map[string]interface{})
	if !ok {
		return ManifestValidationResult{}, fmt.Errorf("pulsarc: unexpected validateManifest return type %T", vm.ToInterface(resVal))
	}

	res := ManifestValidationResult{
		Valid:  asBool(m["valid"]),
		Errors: []string{},
	}
	if errs, ok := m["errors"].([]interface{}); ok {
		for _, item := range errs {
			if s, ok := item.(string); ok {
				res.Errors = append(res.Errors, s)
			}
		}
	}
	return res, nil
}

func (c *Compiler) dispatchLSP(handler string, args []interface{}) (interface{}, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	vmArgs := make([]vm.Value, len(args))
	for i, a := range args {
		v, err := vm.FromInterface(a)
		if err != nil {
			return nil, fmt.Errorf("pulsarc: invalid argument %d for %s: %w", i, handler, err)
		}
		vmArgs[i] = v
	}

	resVal, err := c.v.DispatchHandler(handler, vmArgs)
	if err != nil {
		return nil, fmt.Errorf("pulsarc: %s VM error: %w", handler, err)
	}
	return vm.ToInterface(resVal), nil
}

// LspDiagnostics returns LSP diagnostics for an open document.
func (c *Compiler) LspDiagnostics(uri, text, manifestPath string) ([]interface{}, error) {
	opts := map[string]interface{}{}
	if manifestPath != "" {
		opts["manifestPath"] = c.normalizeFSPath(manifestPath)
	}
	raw, err := c.dispatchLSP("lspDiagnostics", []interface{}{uri, text, opts})
	if err != nil {
		return nil, err
	}
	if list, ok := raw.([]interface{}); ok {
		return list, nil
	}
	return []interface{}{}, nil
}

// LspCompletions returns LSP completion items at position.
func (c *Compiler) LspCompletions(uri, text string, pos map[string]interface{}) ([]interface{}, error) {
	raw, err := c.dispatchLSP("lspCompletions", []interface{}{uri, text, pos})
	if err != nil {
		return nil, err
	}
	if list, ok := raw.([]interface{}); ok {
		return list, nil
	}
	return []interface{}{}, nil
}

// LspHover returns LSP hover info at position (or nil).
func (c *Compiler) LspHover(uri, text string, pos map[string]interface{}) (interface{}, error) {
	return c.dispatchLSP("lspHover", []interface{}{uri, text, pos})
}

// LspDefinition returns LSP definition location at position (or nil).
func (c *Compiler) LspDefinition(uri, text string, pos map[string]interface{}) (interface{}, error) {
	return c.dispatchLSP("lspDefinition", []interface{}{uri, text, pos})
}

// LspSignatureHelp returns LSP signature help at position (or nil).
func (c *Compiler) LspSignatureHelp(uri, text string, pos map[string]interface{}) (interface{}, error) {
	return c.dispatchLSP("lspSignatureHelp", []interface{}{uri, text, pos})
}

// LspDocumentSymbols returns top-level document symbols.
func (c *Compiler) LspDocumentSymbols(text string) ([]interface{}, error) {
	raw, err := c.dispatchLSP("lspDocumentSymbols", []interface{}{text})
	if err != nil {
		return nil, err
	}
	if list, ok := raw.([]interface{}); ok {
		return list, nil
	}
	return []interface{}{}, nil
}

// LspFormattingEdits returns whole-document LSP formatting edits.
func (c *Compiler) LspFormattingEdits(text string) ([]interface{}, error) {
	raw, err := c.dispatchLSP("lspFormattingEdits", []interface{}{text})
	if err != nil {
		return nil, err
	}
	if list, ok := raw.([]interface{}); ok {
		return list, nil
	}
	return []interface{}{}, nil
}

// LspCodeActions returns Quick Fix code actions for overlapping diagnostics.
func (c *Compiler) LspCodeActions(uri, text string, rng map[string]interface{}, diagnostics []interface{}, manifestPath string) ([]interface{}, error) {
	opts := map[string]interface{}{}
	if manifestPath != "" {
		opts["manifestPath"] = c.normalizeFSPath(manifestPath)
	}
	if diagnostics == nil {
		diagnostics = []interface{}{}
	}
	raw, err := c.dispatchLSP("lspCodeActions", []interface{}{uri, text, rng, diagnostics, opts})
	if err != nil {
		return nil, err
	}
	if list, ok := raw.([]interface{}); ok {
		return list, nil
	}
	return []interface{}{}, nil
}
