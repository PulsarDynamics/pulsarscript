package pulsarc

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/PulsarDynamics/pulsarscript/vm"
)

const replLiveSentinel = "__pulsarc_repl_live__"

type replSession struct {
	comp             *Compiler
	w                io.Writer
	errW             io.Writer
	interactive      bool
	strictMode       bool
	inMultiLineMode  bool
	multiLineBuffer  []string
	history          []string
	acceptedSnippets []string
}

func (s *replSession) color(code string) string {
	if !s.interactive {
		return ""
	}
	return code
}

func (s *replSession) printWelcome() {
	bright := s.color("\x1b[1m")
	cyan := s.color("\x1b[36m")
	dim := s.color("\x1b[2m")
	reset := s.color("\x1b[0m")
	ver := s.comp.Version()
	if ver == "" {
		ver = "1.4.0"
	}
	fmt.Fprintf(s.w, "%s%s╔════════════════════════════════════════════╗%s\n", bright, cyan, reset)
	fmt.Fprintf(s.w, "%s%s║     PulsarScript REPL v%-19s ║%s\n", bright, cyan, ver, reset)
	fmt.Fprintf(s.w, "%s%s╚════════════════════════════════════════════╝%s\n", bright, cyan, reset)
	fmt.Fprintf(s.w, "%sType %s.help%s%s for available commands%s\n\n", dim, bright, reset, dim, reset)
}

func (s *replSession) printHelp() {
	bright := s.color("\x1b[1m")
	cyan := s.color("\x1b[36m")
	green := s.color("\x1b[32m")
	yellow := s.color("\x1b[33m")
	reset := s.color("\x1b[0m")
	fmt.Fprintf(s.w, "%s%sAvailable Commands:%s\n", bright, cyan, reset)
	fmt.Fprintf(s.w, "  %s.help%s           - Show this help message\n", green, reset)
	fmt.Fprintf(s.w, "  %s.exit%s           - Exit the REPL\n", green, reset)
	fmt.Fprintf(s.w, "  %s.clear%s          - Clear the screen\n", green, reset)
	fmt.Fprintf(s.w, "  %s.reset%s          - Reset the interpreter state\n", green, reset)
	fmt.Fprintf(s.w, "  %s.strict [on|off]%s - Toggle strict type mode\n", green, reset)
	fmt.Fprintf(s.w, "  %s.history%s        - Show command history\n", green, reset)
	fmt.Fprintf(s.w, "  %s.multiline%s      - Enter multi-line mode (end with empty line)\n", green, reset)
	fmt.Fprintf(s.w, "\n%s%sLanguage Features:%s\n", bright, cyan, reset)
	fmt.Fprintf(s.w, "  • Variables: %svar x = 10;%s\n", yellow, reset)
	fmt.Fprintf(s.w, "  • Functions: %sfunction add(a, b) { return a + b; }%s\n", yellow, reset)
	fmt.Fprintf(s.w, "  • Control flow: %sif, while, for%s\n", yellow, reset)
	fmt.Fprintf(s.w, "  • Built-ins: %stypeOf, number, string, len, toUpper, substr, abs, floor, etc.%s\n\n", yellow, reset)
}

func (s *replSession) prompt() string {
	reset := s.color("\x1b[0m")
	if s.inMultiLineMode {
		return fmt.Sprintf("%s...%s ", s.color("\x1b[33m"), reset)
	}
	return fmt.Sprintf("%s%s»%s ", s.color("\x1b[1m"), s.color("\x1b[36m"), reset)
}

func (s *replSession) processCommand(line string) (handled bool, exit bool) {
	trimmed := strings.ToLower(strings.TrimSpace(line))
	switch trimmed {
	case ".help":
		s.printHelp()
		return true, false
	case ".exit", ".quit":
		fmt.Fprintf(s.w, "%sGoodbye!%s\n", s.color("\x1b[36m"), s.color("\x1b[0m"))
		return true, true
	case ".clear":
		if s.interactive {
			fmt.Fprint(s.w, "\x1b[2J\x1b[H")
		}
		s.printWelcome()
		return true, false
	case ".reset":
		s.acceptedSnippets = nil
		fmt.Fprintf(s.w, "%s✓ Interpreter reset%s\n", s.color("\x1b[32m"), s.color("\x1b[0m"))
		return true, false
	case ".history":
		if len(s.history) == 0 {
			fmt.Fprintf(s.w, "%sNo history yet%s\n", s.color("\x1b[2m"), s.color("\x1b[0m"))
		} else {
			fmt.Fprintf(s.w, "%sHistory:%s\n", s.color("\x1b[36m"), s.color("\x1b[0m"))
			for i, cmd := range s.history {
				fmt.Fprintf(s.w, "  %s%d.%s %s\n", s.color("\x1b[2m"), i+1, s.color("\x1b[0m"), cmd)
			}
		}
		return true, false
	case ".multiline":
		s.inMultiLineMode = true
		fmt.Fprintf(s.w, "%sEntering multi-line mode. Enter an empty line to execute.%s\n", s.color("\x1b[33m"), s.color("\x1b[0m"))
		return true, false
	default:
		if strings.HasPrefix(trimmed, ".strict") {
			parts := strings.Fields(trimmed)
			if len(parts) == 1 {
				mode := "OFF"
				if s.strictMode {
					mode = "ON"
				}
				fmt.Fprintf(s.w, "%sStrict mode: %s%s\n", s.color("\x1b[36m"), mode, s.color("\x1b[0m"))
			} else if parts[1] == "on" {
				s.strictMode = true
				fmt.Fprintf(s.w, "%s✓ Strict mode enabled%s\n", s.color("\x1b[32m"), s.color("\x1b[0m"))
			} else if parts[1] == "off" {
				s.strictMode = false
				fmt.Fprintf(s.w, "%s✓ Strict mode disabled%s\n", s.color("\x1b[32m"), s.color("\x1b[0m"))
			} else {
				fmt.Fprintf(s.w, "%sUsage: .strict [on|off]%s\n", s.color("\x1b[31m"), s.color("\x1b[0m"))
			}
			return true, false
		}
		return false, false
	}
}

func (s *replSession) executeSnippet(snippet string) {
	// First validate the snippet in isolation against accumulated context so
	// syntax/semantic errors report accurate line numbers and never pollute history.
	prefix := ""
	prefixLines := 0
	if len(s.acceptedSnippets) > 0 {
		prefix = strings.Join(s.acceptedSnippets, "\n") + "\n" + fmt.Sprintf("emitEvent(%q);\n", replLiveSentinel)
		prefixLines = strings.Count(prefix, "\n")
	}

	fullSource := prefix + snippet + "\n"
	res, err := s.comp.CompileSource("<repl>.puls", fullSource, false, true, false)
	if err != nil {
		fmt.Fprintf(s.errW, "Unexpected error: %v\n", err)
		return
	}
	if !res.OK {
		if len(res.Errors) > 0 {
			for _, d := range res.Errors {
				line := d.Line - prefixLines
				if line < 1 {
					line = d.Line
				}
				kind := "Semantic"
				if d.Kind == "parse" {
					kind = "Parse"
				}
				fmt.Fprintf(s.errW, "\n%s Error at line %d:\n%s\n\n", kind, line, d.Message)
			}
		} else {
			for _, fe := range res.FormattedErrors {
				fmt.Fprintln(s.errW, fe)
			}
		}
		return
	}

	mod, err := vm.LoadModule([]byte(res.BytecodeJSON))
	if err != nil {
		fmt.Fprintf(s.errW, "VM load error: %v\n", err)
		return
	}

	live := prefixLines == 0
	var runPrints []string
	callbacks := vm.HostCallbacks{
		Print: func(v vm.Value) {
			if live {
				runPrints = append(runPrints, v.String())
			}
		},
		HostCall: func(name string, args []vm.Value) (vm.Value, error) {
			if name == "emitEvent" && len(args) == 1 && args[0].String() == replLiveSentinel {
				live = true
				return vm.Nil(), nil
			}
			return vm.Nil(), nil
		},
	}

	v := vm.NewVM(mod, callbacks)
	for {
		runErr := v.Run()
		if runErr == nil {
			break
		}
		if errors.Is(runErr, vm.ErrYielded) {
			if d := v.SleepRemaining(); d > 0 {
				time.Sleep(d)
			}
			v.Resume()
			continue
		}
		fmt.Fprintf(s.errW, "\nRuntime Error: %v\n\n", runErr)
		return
	}

	for _, line := range runPrints {
		fmt.Fprintln(s.w, line)
	}
	s.acceptedSnippets = append(s.acceptedSnippets, snippet)
}

// RunREPL runs an interactive or piped PulsarScript REPL session backed by the Go VM.
func RunREPL(comp *Compiler, r io.Reader, w, errW io.Writer, interactive bool) error {
	s := &replSession{
		comp:        comp,
		w:           w,
		errW:        errW,
		interactive: interactive,
		strictMode:  true,
	}
	s.printWelcome()

	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)

	if interactive {
		fmt.Fprint(w, s.prompt())
	}

	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		trimmed := strings.TrimSpace(line)

		if s.inMultiLineMode {
			if trimmed == "" {
				code := strings.Join(s.multiLineBuffer, "\n")
				s.multiLineBuffer = nil
				s.inMultiLineMode = false
				if strings.TrimSpace(code) != "" {
					s.history = append(s.history, code)
					s.executeSnippet(code)
				}
			} else {
				s.multiLineBuffer = append(s.multiLineBuffer, line)
			}
			if interactive {
				fmt.Fprint(w, s.prompt())
			}
			continue
		}

		if trimmed == "" {
			if interactive {
				fmt.Fprint(w, s.prompt())
			}
			continue
		}

		if strings.HasPrefix(trimmed, ".") {
			handled, exit := s.processCommand(trimmed)
			if exit {
				return nil
			}
			if handled {
				if interactive {
					fmt.Fprint(w, s.prompt())
				}
				continue
			}
		}

		s.history = append(s.history, trimmed)
		s.executeSnippet(trimmed)
		if interactive {
			fmt.Fprint(w, s.prompt())
		}
	}

	if interactive {
		fmt.Fprintf(w, "\n%sGoodbye!%s\n", s.color("\x1b[36m"), s.color("\x1b[0m"))
	}
	return scanner.Err()
}
