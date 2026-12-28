// pulsarc is the standalone self-hosted PulsarScript compiler and toolchain CLI.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"strconv"
	"strings"
	"time"

	pulsarscriptvm "github.com/PulsarDynamics/pulsarscript/vm"
	"github.com/PulsarDynamics/pulsarscript/vm/pulsarc"
)

type cliOptions struct {
	check         bool
	emitSourcemap bool
	debug         bool
	run           bool
	help          bool
	bundlePath    string
	positional    []string
}

func printUsage(w *os.File) {
	fmt.Fprint(w, `PulsarScript Compiler & Toolchain (self-hosted Go CLI)

Usage:
  pulsarc [options] <input.puls> [output.json]
  pulsarc compile [options] <input.puls> [output.json]
  pulsarc run [--bundle <path>] <input.puls>
  pulsarc fmt [--check|-c] [--write|-w] [--stdin] [--bundle <path>] <file.puls...>
  pulsarc lint [--manifest|-m <path>] [--json] [--max-warnings <n>] [--bundle <path>] <file.puls...>
  pulsarc validate-manifest [--bundle <path>] <AppManifest.json...>
  pulsarc lsp [--bundle <path>]
  pulsarc repl [--bundle <path>]

Compile Options:
  --check, -c          Check syntax and semantics only, don't emit bytecode
  --emit-sourcemap, -s Include line mapping in output
  --debug, -g          Include line map and local variable names for debugger
  --run                Compile and run directly without writing an output file
  --bundle <path>      Use an external compiler bytecode bundle instead of embedded
  --help, -h           Show this help message
`)
}

func loadCompiler(bundlePath string) (*pulsarc.Compiler, error) {
	if bundlePath != "" {
		bundleData, err := os.ReadFile(bundlePath)
		if err != nil {
			return nil, fmt.Errorf("error reading bundle %s: %w", bundlePath, err)
		}
		return pulsarc.NewFromBundle(bundleData)
	}
	return pulsarc.New()
}

func parseCompileArgs(args []string) (cliOptions, error) {
	var opts cliOptions
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--check" || arg == "-c":
			opts.check = true
		case arg == "--emit-sourcemap" || arg == "-s":
			opts.emitSourcemap = true
		case arg == "--debug" || arg == "-g":
			opts.debug = true
			opts.emitSourcemap = true
		case arg == "--run":
			opts.run = true
		case arg == "--help" || arg == "-h":
			opts.help = true
		case arg == "--bundle":
			if i+1 >= len(args) {
				return opts, fmt.Errorf("missing path after --bundle")
			}
			i++
			opts.bundlePath = args[i]
		case strings.HasPrefix(arg, "--bundle="):
			opts.bundlePath = strings.TrimPrefix(arg, "--bundle=")
			if opts.bundlePath == "" {
				return opts, fmt.Errorf("missing path after --bundle=")
			}
		case arg == "--":
			opts.positional = append(opts.positional, args[i+1:]...)
			i = len(args)
		case strings.HasPrefix(arg, "-"):
			return opts, fmt.Errorf("unknown option: %s", arg)
		default:
			opts.positional = append(opts.positional, arg)
		}
	}
	return opts, nil
}

func defaultOutputPath(inputPath string) string {
	switch {
	case strings.HasSuffix(inputPath, ".puls"):
		return strings.TrimSuffix(inputPath, ".puls") + ".json"
	case strings.HasSuffix(inputPath, ".poo"):
		return strings.TrimSuffix(inputPath, ".poo") + ".json"
	default:
		return inputPath + ".json"
	}
}

func runCompiledBytecode(bytecodeJSON string) error {
	mod, err := pulsarscriptvm.LoadModule([]byte(bytecodeJSON))
	if err != nil {
		return fmt.Errorf("failed to load compiled module: %w", err)
	}
	callbacks := pulsarscriptvm.HostCallbacks{
		Print: func(v pulsarscriptvm.Value) {
			fmt.Println(v.String())
		},
		HostCall: func(name string, args []pulsarscriptvm.Value) (pulsarscriptvm.Value, error) {
			switch name {
			case "fsExists":
				return pulsarscriptvm.Bool(false), nil
			case "fsList":
				return pulsarscriptvm.Array(nil), nil
			case "fsWrite", "fsDelete":
				return pulsarscriptvm.Bool(false), nil
			default:
				return pulsarscriptvm.Nil(), nil
			}
		},
	}

	v := pulsarscriptvm.NewVM(mod, callbacks)
	for {
		err := v.Run()
		if err == nil {
			return nil
		}
		if errors.Is(err, pulsarscriptvm.ErrYielded) {
			if d := v.SleepRemaining(); d > 0 {
				time.Sleep(d)
			}
			v.Resume()
			continue
		}
		return err
	}
}

func cmdCompile(args []string, forceRun bool) {
	opts, err := parseCompileArgs(args)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}
	if forceRun {
		opts.run = true
	}

	if opts.help {
		printUsage(os.Stdout)
		return
	}

	if len(opts.positional) == 0 {
		printUsage(os.Stderr)
		os.Exit(1)
	}

	inputPath := opts.positional[0]
	if strings.HasSuffix(inputPath, ".poo") {
		fmt.Fprintf(os.Stderr, "warning: %s: the .poo extension is deprecated; rename the file to .puls\n", inputPath)
	}

	outputPath := defaultOutputPath(inputPath)
	if len(opts.positional) > 1 {
		outputPath = opts.positional[1]
	}

	comp, err := loadCompiler(opts.bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Compilation error: %v\n", err)
		os.Exit(1)
	}

	emitSourcemap := opts.emitSourcemap || opts.run
	res, err := comp.CompileFile(inputPath, opts.check, emitSourcemap, opts.debug)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Compilation error: %v\n", err)
		os.Exit(1)
	}

	for _, w := range res.Warnings {
		fmt.Fprintf(os.Stderr, "warning: line %d: %s\n", w.Line, w.Message)
	}

	if !res.OK {
		if len(res.FormattedErrors) > 0 {
			for _, fe := range res.FormattedErrors {
				fmt.Fprintln(os.Stderr, fe)
			}
		} else {
			for _, d := range res.Errors {
				if d.File != "" {
					fmt.Fprintf(os.Stderr, "Error in %s (line %d): %s\n", d.File, d.Line, d.Message)
				} else {
					fmt.Fprintf(os.Stderr, "Error (line %d): %s\n", d.Line, d.Message)
				}
			}
		}
		os.Exit(1)
	}

	if opts.check {
		fmt.Printf("✓ Valid: %s\n", inputPath)
		return
	}

	if opts.run {
		if err := runCompiledBytecode(res.BytecodeJSON); err != nil {
			fmt.Fprintf(os.Stderr, "Runtime error: %v\n", err)
			os.Exit(1)
		}
		return
	}

	if err := os.WriteFile(outputPath, []byte(res.BytecodeJSON), 0644); err != nil {
		fmt.Fprintf(os.Stderr, "Error writing %s: %v\n", outputPath, err)
		os.Exit(1)
	}

	fmt.Printf("✓ Compiled to %s\n", outputPath)
	if opts.emitSourcemap {
		if mod, err := pulsarscriptvm.LoadModule([]byte(res.BytecodeJSON)); err == nil {
			fmt.Printf("  (includes source map with %d entries)\n", len(mod.LineMap))
		}
	}
}

func cmdFmt(args []string) {
	check := false
	write := false
	useStdin := false
	help := false
	bundlePath := ""
	var files []string

	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--check" || arg == "-c":
			check = true
		case arg == "--write" || arg == "-w":
			write = true
		case arg == "--stdin":
			useStdin = true
		case arg == "--help" || arg == "-h":
			help = true
		case arg == "--bundle":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing path after --bundle")
				os.Exit(1)
			}
			i++
			bundlePath = args[i]
		case strings.HasPrefix(arg, "--bundle="):
			bundlePath = strings.TrimPrefix(arg, "--bundle=")
		case strings.HasPrefix(arg, "-"):
			fmt.Fprintf(os.Stderr, "Error: unknown option: %s\n", arg)
			os.Exit(1)
		default:
			files = append(files, arg)
		}
	}

	if help || (!useStdin && len(files) == 0) {
		fmt.Print(`PulsarScript Formatter

Usage: pulsarc fmt [options] <file.puls...>

Options:
  --check, -c      Exit 1 if any file is not canonically formatted
  --write, -w      Rewrite files in place
  --stdin          Read source from stdin and write formatted output to stdout
  --bundle <path>  Use an external compiler bytecode bundle instead of embedded
  --help, -h       Show this help message
`)
		if !help {
			os.Exit(1)
		}
		return
	}

	comp, err := loadCompiler(bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}

	if useStdin {
		data, err := io.ReadAll(os.Stdin)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error reading stdin: %v\n", err)
			os.Exit(1)
		}
		src := string(data)
		res, err := comp.FormatSource(src, "")
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		if !res.OK {
			for _, fe := range res.FormattedErrors {
				fmt.Fprintln(os.Stderr, fe)
			}
			os.Exit(1)
		}
		if check {
			if res.Formatted != src {
				os.Exit(1)
			}
			return
		}
		fmt.Print(res.Formatted)
		return
	}

	unformatted := 0
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error reading %s: %v\n", file, err)
			os.Exit(1)
		}
		src := string(data)
		res, err := comp.FormatSource(src, file)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		if !res.OK {
			for _, fe := range res.FormattedErrors {
				fmt.Fprintln(os.Stderr, fe)
			}
			os.Exit(1)
		}
		if check {
			if res.Formatted != src {
				fmt.Println(file)
				unformatted++
			}
		} else if write {
			if res.Formatted != src {
				if err := os.WriteFile(file, []byte(res.Formatted), 0644); err != nil {
					fmt.Fprintf(os.Stderr, "Error writing %s: %v\n", file, err)
					os.Exit(1)
				}
			}
		} else {
			fmt.Print(res.Formatted)
		}
	}

	if check && unformatted > 0 {
		os.Exit(1)
	}
}

func cmdLint(args []string) {
	jsonOut := false
	help := false
	manifestPath := ""
	bundlePath := ""
	maxWarnings := math.MaxInt
	var files []string

	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--json":
			jsonOut = true
		case arg == "--help" || arg == "-h":
			help = true
		case arg == "--manifest" || arg == "-m":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing path after --manifest")
				os.Exit(1)
			}
			i++
			manifestPath = args[i]
		case arg == "--max-warnings":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing number after --max-warnings")
				os.Exit(1)
			}
			i++
			n, err := strconv.Atoi(args[i])
			if err != nil || n < 0 {
				fmt.Fprintf(os.Stderr, "Error: invalid --max-warnings value: %s\n", args[i])
				os.Exit(1)
			}
			maxWarnings = n
		case arg == "--bundle":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing path after --bundle")
				os.Exit(1)
			}
			i++
			bundlePath = args[i]
		case strings.HasPrefix(arg, "--bundle="):
			bundlePath = strings.TrimPrefix(arg, "--bundle=")
		case strings.HasPrefix(arg, "-"):
			fmt.Fprintf(os.Stderr, "Error: unknown option: %s\n", arg)
			os.Exit(1)
		default:
			files = append(files, arg)
		}
	}

	if help || len(files) == 0 {
		fmt.Print(`PulsarScript Linter

Usage: pulsarc lint [options] <file.puls...>

Options:
  --manifest, -m <path>  Path to AppManifest.json (auto-discovered by default)
  --json                 Print diagnostics as JSON
  --max-warnings <n>     Fail if warning count exceeds <n>
  --bundle <path>        Use an external compiler bytecode bundle instead of embedded
  --help, -h             Show this help message
`)
		if !help {
			os.Exit(1)
		}
		return
	}

	comp, err := loadCompiler(bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}

	allDiags := make([]pulsarc.LintDiagnostic, 0)
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error reading %s: %v\n", file, err)
			os.Exit(1)
		}
		diags, err := comp.LintSource(string(data), pulsarc.LintRequest{
			FilePath:     file,
			ManifestPath: manifestPath,
		})
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		allDiags = append(allDiags, diags...)
	}

	errorCount := 0
	warningCount := 0
	for _, d := range allDiags {
		if d.Severity == "error" {
			errorCount++
		} else {
			warningCount++
		}
	}

	if jsonOut {
		payload := map[string]interface{}{
			"diagnostics": allDiags,
			"errors":      errorCount,
			"warnings":    warningCount,
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(payload)
	} else {
		for _, d := range allDiags {
			locFile := d.File
			if locFile == "" {
				locFile = "<input>"
			}
			fmt.Printf("%s:%d:%d: %s [%s] %s\n", locFile, d.Line, d.Column, d.Severity, d.Rule, d.Message)
		}
		if len(allDiags) > 0 {
			fmt.Printf("\n%d error(s), %d warning(s).\n", errorCount, warningCount)
		}
	}

	if errorCount > 0 || warningCount > maxWarnings {
		os.Exit(1)
	}
}

func cmdValidateManifest(args []string) {
	jsonOut := false
	help := false
	bundlePath := ""
	var files []string

	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--json":
			jsonOut = true
		case arg == "--help" || arg == "-h":
			help = true
		case arg == "--bundle":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing path after --bundle")
				os.Exit(1)
			}
			i++
			bundlePath = args[i]
		case strings.HasPrefix(arg, "--bundle="):
			bundlePath = strings.TrimPrefix(arg, "--bundle=")
		case strings.HasPrefix(arg, "-"):
			fmt.Fprintf(os.Stderr, "Error: unknown option: %s\n", arg)
			os.Exit(1)
		default:
			files = append(files, arg)
		}
	}

	if help || len(files) == 0 {
		fmt.Print(`PulsarScript Manifest Validator

Usage: pulsarc validate-manifest [--json] [--bundle <path>] <AppManifest.json...>
`)
		if !help {
			os.Exit(1)
		}
		return
	}

	comp, err := loadCompiler(bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}

	anyInvalid := false
	results := make([]map[string]interface{}, 0, len(files))
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error reading %s: %v\n", file, err)
			os.Exit(1)
		}
		var parsed interface{}
		if err := json.Unmarshal(data, &parsed); err != nil {
			res := pulsarc.ManifestValidationResult{
				Valid:  false,
				Errors: []string{fmt.Sprintf("invalid JSON: %v", err)},
			}
			anyInvalid = true
			if jsonOut {
				results = append(results, map[string]interface{}{"file": file, "valid": res.Valid, "errors": res.Errors})
			} else {
				fmt.Fprintf(os.Stderr, "✗ %s: %s\n", file, res.Errors[0])
			}
			continue
		}
		res, err := comp.ValidateManifest(parsed)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		if !res.Valid {
			anyInvalid = true
		}
		if jsonOut {
			results = append(results, map[string]interface{}{"file": file, "valid": res.Valid, "errors": res.Errors})
		} else if res.Valid {
			fmt.Printf("✓ Valid: %s\n", file)
		} else {
			fmt.Fprintf(os.Stderr, "✗ Invalid: %s\n", file)
			for _, e := range res.Errors {
				fmt.Fprintf(os.Stderr, "  - %s\n", e)
			}
		}
	}

	if jsonOut {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if len(results) == 1 {
			_ = enc.Encode(results[0])
		} else {
			_ = enc.Encode(results)
		}
	}
	if anyInvalid {
		os.Exit(1)
	}
}

func parseBundleOnlyArgs(args []string, usage string) (bundlePath string, showHelp bool) {
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--help" || arg == "-h":
			return "", true
		case arg == "--bundle":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "Error: missing path after --bundle")
				os.Exit(1)
			}
			i++
			bundlePath = args[i]
		case strings.HasPrefix(arg, "--bundle="):
			bundlePath = strings.TrimPrefix(arg, "--bundle=")
		default:
			fmt.Fprintf(os.Stderr, "Error: unknown option: %s\n%s", arg, usage)
			os.Exit(1)
		}
	}
	return bundlePath, false
}

func cmdLSP(args []string) {
	usage := "Usage: pulsarc lsp [--bundle <path>]\n"
	bundlePath, showHelp := parseBundleOnlyArgs(args, usage)
	if showHelp {
		fmt.Print(usage)
		return
	}
	comp, err := loadCompiler(bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "LSP startup error: %v\n", err)
		os.Exit(1)
	}
	os.Exit(pulsarc.ServeLSP(comp, os.Stdin, os.Stdout))
}

func isTerminal(f *os.File) bool {
	fi, err := f.Stat()
	if err != nil {
		return false
	}
	return (fi.Mode() & os.ModeCharDevice) != 0
}

func cmdREPL(args []string) {
	usage := "Usage: pulsarc repl [--bundle <path>]\n"
	bundlePath, showHelp := parseBundleOnlyArgs(args, usage)
	if showHelp {
		fmt.Print(usage)
		return
	}
	comp, err := loadCompiler(bundlePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "REPL startup error: %v\n", err)
		os.Exit(1)
	}
	if err := pulsarc.RunREPL(comp, os.Stdin, os.Stdout, os.Stderr, isTerminal(os.Stdin)); err != nil {
		fmt.Fprintf(os.Stderr, "REPL error: %v\n", err)
		os.Exit(1)
	}
}

func main() {
	args := os.Args[1:]
	if len(args) == 0 {
		printUsage(os.Stderr)
		os.Exit(1)
	}

	switch args[0] {
	case "compile":
		cmdCompile(args[1:], false)
	case "run":
		cmdCompile(args[1:], true)
	case "fmt":
		cmdFmt(args[1:])
	case "lint":
		cmdLint(args[1:])
	case "validate-manifest":
		cmdValidateManifest(args[1:])
	case "lsp":
		cmdLSP(args[1:])
	case "repl":
		cmdREPL(args[1:])
	default:
		cmdCompile(args, false)
	}
}
