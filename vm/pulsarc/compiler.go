// Package pulsarc provides the self-hosted PulsarScript compiler backed by the
// embedded Stage 2 compiler bytecode executed inside the Go PulsarScript VM.
package pulsarc

import (
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/PulsarDynamics/pulsarscript/vm"
)

//go:embed pulsarc.bundle.json
var embeddedBundle []byte

// EmbeddedBundle returns a defensive copy of the embedded Stage 2 compiler bytecode JSON.
func EmbeddedBundle() []byte {
	out := make([]byte, len(embeddedBundle))
	copy(out, embeddedBundle)
	return out
}

// CompilerVMConfig returns the VM configuration tuned for self-hosted compilation:
// deep call/operand stacks (for deeply nested expressions/ASTs) with lifted step,
// duration, memory, heap, collection, and string budgets.
func CompilerVMConfig() vm.VMConfig {
	return vm.VMConfig{
		MaxStackDepth:    4096,
		MaxCallDepth:     1024,
		MaxHeapCount:     -1,
		MaxStringBytes:   -1,
		MaxCollectionLen: -1,
		MaxMemoryBytes:   -1,
		MaxSteps:         -1,
		MaxDuration:      -1,
	}
}

// Diagnostic represents a parse, semantic, or compile-driver error returned by pulsarc.
type Diagnostic struct {
	Kind    string
	File    string
	Line    int
	Column  int
	Message string
}

// Warning represents a non-fatal compiler warning (for example deprecated symbols).
type Warning struct {
	Line    int
	Column  int
	Message string
}

// CompileRequest configures a single compilation call into the self-hosted compiler.
type CompileRequest struct {
	EntryPath       string
	Source          *string
	Files           map[string]string
	Check           bool
	EmitSourcemap   bool
	Debug           bool
	CompilerVersion string
}

// CompileResult holds the structured output produced by compileEntry.
type CompileResult struct {
	OK              bool
	Stage           string
	Errors          []Diagnostic
	FormattedErrors []string
	Warnings        []Warning
	BytecodeJSON    string
}

type options struct {
	hostAPIJSON string
	readFile    func(path string) (string, bool)
	fileExists  func(path string) bool
	useOSFS     bool
}

// Option customizes a Compiler instance.
type Option func(*options)

// WithHostAPIJSON overrides the host API JSON registry passed to initCompiler.
func WithHostAPIJSON(raw string) Option {
	return func(o *options) {
		o.hostAPIJSON = raw
	}
}

// WithReadFile sets a custom callback used to resolve fsRead calls from the compiler.
func WithReadFile(fn func(path string) (string, bool)) Option {
	return func(o *options) {
		o.readFile = fn
	}
}

// WithFileExists sets a custom callback used to resolve fsExists calls from the compiler.
func WithFileExists(fn func(path string) bool) Option {
	return func(o *options) {
		o.fileExists = fn
	}
}

// WithOSFS enables or disables falling back to os.ReadFile / os.Stat for fsRead and
// fsExists when custom callbacks are not provided. Defaults to true.
func WithOSFS(enabled bool) Option {
	return func(o *options) {
		o.useOSFS = enabled
	}
}

// Compiler wraps an initialized VM running the PulsarScript self-hosted compiler.
// Methods on Compiler are safe for concurrent use by multiple goroutines.
type Compiler struct {
	mu      sync.Mutex
	v       *vm.VM
	useOSFS bool
	version string
}

// New initializes a Compiler using the embedded Stage 2 bytecode bundle.
func New(opts ...Option) (*Compiler, error) {
	return NewFromBundle(embeddedBundle, opts...)
}

// NewFromBundle initializes a Compiler from an explicit compiler bytecode bundle JSON.
func NewFromBundle(bundleJSON []byte, opts ...Option) (*Compiler, error) {
	cfg := options{
		hostAPIJSON: vm.HostAPIJSON(),
		useOSFS:     true,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(&cfg)
		}
	}

	mod, err := vm.LoadModule(bundleJSON)
	if err != nil {
		return nil, fmt.Errorf("pulsarc: failed to load compiler bundle: %w", err)
	}

	callbacks := vm.HostCallbacks{
		HostCall: func(name string, args []vm.Value) (vm.Value, error) {
			switch name {
			case "fsRead":
				if len(args) == 0 {
					return vm.Nil(), nil
				}
				p := args[0].String()
				if cfg.readFile != nil {
					if contents, ok := cfg.readFile(p); ok {
						return vm.String(contents), nil
					}
					return vm.Nil(), nil
				}
				if cfg.useOSFS {
					data, err := os.ReadFile(filepath.FromSlash(p))
					if err != nil {
						return vm.Nil(), nil
					}
					return vm.String(string(data)), nil
				}
				return vm.Nil(), nil
			case "fsExists":
				if len(args) == 0 {
					return vm.Bool(false), nil
				}
				p := args[0].String()
				if cfg.fileExists != nil {
					return vm.Bool(cfg.fileExists(p)), nil
				}
				if cfg.useOSFS {
					_, err := os.Stat(filepath.FromSlash(p))
					return vm.Bool(err == nil), nil
				}
				return vm.Bool(false), nil
			default:
				return vm.Nil(), nil
			}
		},
	}

	v := vm.NewVMWithConfig(mod, callbacks, CompilerVMConfig())
	if err := v.Run(); err != nil {
		return nil, fmt.Errorf("pulsarc: compiler startup failed: %w", err)
	}

	initRes, err := v.DispatchHandler("initCompiler", []vm.Value{vm.String(cfg.hostAPIJSON)})
	if err != nil {
		return nil, fmt.Errorf("pulsarc: initCompiler failed: %w", err)
	}
	initMap, ok := vm.ToInterface(initRes).(map[string]interface{})
	if !ok || !asBool(initMap["ok"]) {
		return nil, fmt.Errorf("pulsarc: initCompiler returned unexpected result: %v", vm.ToInterface(initRes))
	}

	return &Compiler{
		v:       v,
		useOSFS: cfg.useOSFS,
		version: asString(initMap["version"]),
	}, nil
}

// Version returns the self-hosted compiler version reported by initCompiler.
func (c *Compiler) Version() string {
	return c.version
}

// Compile compiles a single entry script (plus any static imports) and returns diagnostics or bytecode JSON.
func (c *Compiler) Compile(req CompileRequest) (CompileResult, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	entryPath := req.EntryPath
	if req.Files == nil && c.useOSFS && entryPath != "" && !strings.HasPrefix(entryPath, "<") {
		if abs, err := filepath.Abs(entryPath); err == nil {
			entryPath = filepath.ToSlash(abs)
		} else {
			entryPath = filepath.ToSlash(entryPath)
		}
	}

	reqMap := map[string]interface{}{
		"check":         req.Check,
		"emitSourcemap": req.EmitSourcemap || req.Debug,
		"debug":         req.Debug,
	}
	if entryPath != "" {
		reqMap["entryPath"] = entryPath
	}
	if req.Source != nil {
		reqMap["source"] = *req.Source
	}
	if req.Files != nil {
		filesObj := make(map[string]interface{}, len(req.Files))
		for k, val := range req.Files {
			filesObj[k] = val
		}
		reqMap["files"] = filesObj
	}
	if req.CompilerVersion != "" {
		reqMap["compilerVersion"] = req.CompilerVersion
	}

	arg, err := vm.FromInterface(reqMap)
	if err != nil {
		return CompileResult{}, fmt.Errorf("pulsarc: invalid compile request: %w", err)
	}

	resVal, err := c.v.DispatchHandler("compileEntry", []vm.Value{arg})
	if err != nil {
		return CompileResult{}, fmt.Errorf("pulsarc: compiler VM error: %w", err)
	}

	return decodeCompileResult(vm.ToInterface(resVal))
}

// CompileFile reads and compiles a source file from disk.
func (c *Compiler) CompileFile(path string, check, emitSourcemap, debug bool) (CompileResult, error) {
	return c.Compile(CompileRequest{
		EntryPath:     path,
		Check:         check,
		EmitSourcemap: emitSourcemap,
		Debug:         debug,
	})
}

// CompileSource compiles an in-memory source string with the given logical entry path.
func (c *Compiler) CompileSource(entryPath, source string, check, emitSourcemap, debug bool) (CompileResult, error) {
	return c.Compile(CompileRequest{
		EntryPath:     entryPath,
		Source:        &source,
		Check:         check,
		EmitSourcemap: emitSourcemap,
		Debug:         debug,
	})
}

func decodeCompileResult(raw interface{}) (CompileResult, error) {
	m, ok := raw.(map[string]interface{})
	if !ok {
		return CompileResult{}, fmt.Errorf("pulsarc: unexpected compileEntry return type %T", raw)
	}

	res := CompileResult{
		OK:           asBool(m["ok"]),
		Stage:        asString(m["stage"]),
		BytecodeJSON: asString(m["bytecodeJson"]),
	}

	if errs, ok := m["errors"].([]interface{}); ok {
		res.Errors = make([]Diagnostic, 0, len(errs))
		for _, item := range errs {
			em, ok := item.(map[string]interface{})
			if !ok {
				continue
			}
			res.Errors = append(res.Errors, Diagnostic{
				Kind:    asString(em["kind"]),
				File:    asString(em["file"]),
				Line:    asInt(em["line"]),
				Column:  asInt(em["column"]),
				Message: asString(em["message"]),
			})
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

	if warnings, ok := m["warnings"].([]interface{}); ok {
		res.Warnings = make([]Warning, 0, len(warnings))
		for _, item := range warnings {
			wm, ok := item.(map[string]interface{})
			if !ok {
				continue
			}
			res.Warnings = append(res.Warnings, Warning{
				Line:    asInt(wm["line"]),
				Column:  asInt(wm["column"]),
				Message: asString(wm["message"]),
			})
		}
	}

	return res, nil
}

func asBool(v interface{}) bool {
	b, _ := v.(bool)
	return b
}

func asString(v interface{}) string {
	s, _ := v.(string)
	return s
}

func asInt(v interface{}) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	default:
		return 0
	}
}
