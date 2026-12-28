package vm

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// DisasmConstant describes one constant table entry in structured disassembly output.
type DisasmConstant struct {
	Index int    `json:"index"`
	Type  string `json:"type"`
	Value string `json:"value"`
}

// DisasmFunction describes one compiled function in structured disassembly output.
type DisasmFunction struct {
	Name       string   `json:"name"`
	Address    int      `json:"address"`
	EndAddress int      `json:"endAddress"`
	Arity      int      `json:"arity"`
	Locals     int      `json:"locals"`
	LocalNames []string `json:"localNames,omitempty"`
	Variadic   bool     `json:"variadic,omitempty"`
	RetIPs     []int    `json:"retIPs"`
	IsExported bool     `json:"isExported,omitempty"`
	IsService  bool     `json:"isService,omitempty"`
}

// DisasmInstruction describes one decoded bytecode instruction.
type DisasmInstruction struct {
	IP       int    `json:"ip"`
	Opcode   string `json:"opcode"`
	Operands []int  `json:"operands,omitempty"`
	Line     int    `json:"line,omitempty"`
	Comment  string `json:"comment,omitempty"`
}

// Disassembly is the structured bytecode disassembly returned by DisassembleStructured.
type Disassembly struct {
	Version        int                 `json:"version"`
	Compiler       string              `json:"compiler,omitempty"`
	SourceHash     string              `json:"sourceHash,omitempty"`
	BytecodeSHA256 string              `json:"bytecodeSha256,omitempty"`
	Constants      []DisasmConstant    `json:"constants"`
	Functions      []DisasmFunction    `json:"functions"`
	Instructions   []DisasmInstruction `json:"instructions"`
	Listing        string              `json:"listing"`
}

// DecompMeta supplies host-level metadata for emitting a .puls.decomp file.
type DecompMeta struct {
	AppID          string   `json:"appId"`
	Version        string   `json:"version"`
	BytecodeSHA256 string   `json:"bytecodeSha256"`
	Compiler       string   `json:"compiler,omitempty"`
	Exports        []string `json:"exports,omitempty"`
	Services       []string `json:"services,omitempty"`
}

// DisassembleStructured decodes a compiled Module into structured constants, functions
// (including endAddress and OpReturn offsets), instructions with comments, and a text listing.
func DisassembleStructured(mod Module) Disassembly {
	constants := make([]DisasmConstant, len(mod.Constants))
	for i, c := range mod.Constants {
		constants[i] = DisasmConstant{
			Index: i,
			Type:  typeName(c),
			Value: c.String(),
		}
	}

	addrs := make([]int, 0, len(mod.Functions))
	for addr := range mod.Functions {
		addrs = append(addrs, addr)
	}
	sort.Ints(addrs)

	funcs := make([]DisasmFunction, len(addrs))
	for i, addr := range addrs {
		fn := mod.Functions[addr]
		endAddr := len(mod.Code)
		if i+1 < len(addrs) {
			endAddr = addrs[i+1]
		}
		// Compiler emits a function-skip OpJump immediately before the function entry.
		if addr >= 2 && byte(mod.Code[addr-2]) == OpJump {
			target := addr + mod.Code[addr-1]
			if target > addr && target <= len(mod.Code) {
				endAddr = target
			}
		}
		var localNames []string
		if len(fn.LocalNames) > 0 {
			localNames = append([]string(nil), fn.LocalNames...)
		}
		funcs[i] = DisasmFunction{
			Name:       fn.Name,
			Address:    fn.Address,
			EndAddress: endAddr,
			Arity:      fn.Arity,
			Locals:     fn.Locals,
			LocalNames: localNames,
			Variadic:   fn.Variadic,
			RetIPs:     []int{},
		}
	}

	// Map instruction address to innermost containing function index for local-name comments and retIPs.
	fnIdxAt := func(ip int) int {
		return innermostFuncIdx(funcs, ip)
	}

	constStr := func(idx int) (string, bool) {
		if idx < 0 || idx >= len(mod.Constants) {
			return "", false
		}
		return mod.Constants[idx].repr(), true
	}
	constRawStr := func(idx int) (string, bool) {
		if idx < 0 || idx >= len(mod.Constants) {
			return "", false
		}
		return mod.Constants[idx].String(), true
	}
	localNameFor := func(fnIdx, slot int) string {
		if fnIdx >= 0 {
			return formatLocalName(&funcs[fnIdx], slot)
		}
		return fmt.Sprintf("local_%d", slot)
	}

	insts := make([]DisasmInstruction, 0, len(mod.Code)/2+1)
	var listing strings.Builder
	fmt.Fprintf(&listing, "=== Bytecode Disassembly ===\n")
	if mod.Version > 0 {
		fmt.Fprintf(&listing, "Format: version %d, %s, source %s\n", mod.Version, mod.Compiler, mod.SourceHash)
	} else {
		fmt.Fprintf(&listing, "Format: version 0 (no header)\n")
	}
	fmt.Fprintf(&listing, "Constants: %d\n", len(constants))
	for _, c := range constants {
		fmt.Fprintf(&listing, "  [%d] %s\n", c.Index, c.Value)
	}
	fmt.Fprintf(&listing, "\nFunctions: %d\n", len(funcs))
	for _, fn := range funcs {
		fmt.Fprintf(&listing, "  %s @ %d (arity: %d, locals: %d)\n", fn.Name, fn.Address, fn.Arity, fn.Locals)
	}
	fmt.Fprintf(&listing, "\nCode: %d words\n", len(mod.Code))

	for ip := 0; ip < len(mod.Code); {
		op := byte(mod.Code[ip])
		name, opCount, _ := OpcodeName(op)
		var operands []int
		for j := 1; j <= opCount && ip+j < len(mod.Code); j++ {
			operands = append(operands, mod.Code[ip+j])
		}
		line := 0
		if ip < len(mod.LineMap) && mod.LineMap[ip] > 0 {
			line = mod.LineMap[ip]
		}

		fnIdx := fnIdxAt(ip)
		if op == OpReturn && fnIdx >= 0 {
			funcs[fnIdx].RetIPs = append(funcs[fnIdx].RetIPs, ip)
		}

		comment := ""
		switch op {
		case OpConst:
			if len(operands) == 1 {
				if s, ok := constStr(operands[0]); ok {
					comment = s
				}
			}
		case OpDefineGlobal, OpGetGlobal, OpSetGlobal:
			if len(operands) == 1 {
				if s, ok := constRawStr(operands[0]); ok {
					comment = s
				}
			}
		case OpHostCall:
			if len(operands) == 2 {
				if s, ok := constRawStr(operands[0]); ok {
					comment = fmt.Sprintf("%s/%d", s, operands[1])
				}
			}
		case OpCall:
			if len(operands) == 2 {
				if targetFn, ok := mod.Functions[operands[0]]; ok && targetFn.Name != "" {
					comment = fmt.Sprintf("%s/%d", targetFn.Name, operands[1])
				} else {
					comment = fmt.Sprintf("fn@%d/%d", operands[0], operands[1])
				}
			}
		case OpFunc, OpClosure:
			if len(operands) == 1 {
				if targetFn, ok := mod.Functions[operands[0]]; ok && targetFn.Name != "" {
					comment = targetFn.Name
				} else {
					comment = fmt.Sprintf("fn@%d", operands[0])
				}
			}
		case OpJump, OpJumpIfFalse, OpTryPush:
			if len(operands) == 1 {
				target := ip + 2 + operands[0]
				comment = fmt.Sprintf("-> %04d", target)
			}
		case OpGetLocal, OpSetLocal, OpCloseUpvalue:
			if len(operands) == 1 {
				comment = localNameFor(fnIdx, operands[0])
			}
		case OpIndexGet, OpIndexSet:
			if len(operands) == 1 {
				if operands[0] == 1 {
					comment = "member"
				} else {
					comment = "index"
				}
			}
		}

		insts = append(insts, DisasmInstruction{
			IP:       ip,
			Opcode:   name,
			Operands: operands,
			Line:     line,
			Comment:  comment,
		})

		lineSuffix := ""
		if line > 0 {
			lineSuffix = fmt.Sprintf(" ; line %d", line)
		}
		if comment != "" {
			lineSuffix += " ; " + comment
		}
		switch len(operands) {
		case 0:
			fmt.Fprintf(&listing, "  %04d: %s%s\n", ip, name, lineSuffix)
		case 1:
			fmt.Fprintf(&listing, "  %04d: %s %d%s\n", ip, name, operands[0], lineSuffix)
		default:
			parts := make([]string, len(operands))
			for i, ov := range operands {
				parts[i] = strconv.Itoa(ov)
			}
			fmt.Fprintf(&listing, "  %04d: %s %s%s\n", ip, name, strings.Join(parts, " "), lineSuffix)
		}

		step := 1 + opCount
		if ip+step > len(mod.Code) {
			step = len(mod.Code) - ip
		}
		ip += step
	}

	return Disassembly{
		Version:      mod.Version,
		Compiler:     mod.Compiler,
		SourceHash:   mod.SourceHash,
		Constants:    constants,
		Functions:    funcs,
		Instructions: insts,
		Listing:      listing.String(),
	}
}

// FormatDecomp renders a Disassembly into the canonical .puls.decomp text format.
func FormatDecomp(meta DecompMeta, d Disassembly) string {
	var b strings.Builder
	b.WriteString("// @format pulsarscript-decomp/1\n")
	if meta.AppID != "" {
		fmt.Fprintf(&b, "// @app %s\n", meta.AppID)
	}
	if meta.Version != "" {
		fmt.Fprintf(&b, "// @version %s\n", meta.Version)
	}
	hash := meta.BytecodeSHA256
	if hash == "" {
		hash = d.BytecodeSHA256
	}
	if hash != "" {
		if !strings.HasPrefix(hash, "sha256:") {
			hash = "sha256:" + hash
		}
		fmt.Fprintf(&b, "// @bytecodeHash %s\n", hash)
	}
	compiler := meta.Compiler
	if compiler == "" {
		compiler = d.Compiler
	}
	if compiler == "" {
		compiler = fmt.Sprintf("pulsarscript bytecode-v%d", d.Version)
	}
	fmt.Fprintf(&b, "// @compiler %s\n", compiler)
	b.WriteByte('\n')

	exportSet := make(map[string]bool, len(meta.Exports))
	for _, name := range meta.Exports {
		exportSet[name] = true
	}
	serviceSet := make(map[string]bool, len(meta.Services))
	for _, name := range meta.Services {
		serviceSet[name] = true
	}

	if len(d.Constants) > 0 {
		b.WriteString("// @constants\n")
		for _, c := range d.Constants {
			fmt.Fprintf(&b, "//   [%d] (%s) %s\n", c.Index, c.Type, c.Value)
		}
		b.WriteByte('\n')
	}

	fnNamesByAddr := make(map[int]string, len(d.Functions))
	fnBySkipIP := make(map[int]int, len(d.Functions))
	for i, fn := range d.Functions {
		fnNamesByAddr[fn.Address] = fn.Name
		if fn.Address >= 2 {
			fnBySkipIP[fn.Address-2] = i
		}
	}

	skipJumpAt := make(map[int]bool, len(d.Functions))
	for _, inst := range d.Instructions {
		if inst.Opcode != "JUMP" || len(inst.Operands) != 1 {
			continue
		}
		if fi, ok := fnBySkipIP[inst.IP]; ok {
			fn := d.Functions[fi]
			if inst.IP+2+inst.Operands[0] == fn.EndAddress {
				skipJumpAt[inst.IP] = true
			}
		}
	}

	firstFnAddr := -1
	if len(d.Functions) > 0 {
		firstFnAddr = d.Functions[0].Address
	}

	// Render top-level init and trailing main instructions separately from function bodies.
	var initInsts []DisasmInstruction
	var mainInsts []DisasmInstruction
	for _, inst := range d.Instructions {
		if skipJumpAt[inst.IP] {
			continue
		}
		if innermostFuncIdx(d.Functions, inst.IP) != -1 {
			continue
		}
		if firstFnAddr < 0 || inst.IP < firstFnAddr {
			initInsts = append(initInsts, inst)
		} else {
			mainInsts = append(mainInsts, inst)
		}
	}
	if len(initInsts) > 0 {
		b.WriteString("// @init\n")
		writeDecompBody(&b, initInsts, d.Constants, fnNamesByAddr, nil, false, "")
		b.WriteByte('\n')
	}

	for fi, fn := range d.Functions {
		name := fn.Name
		if name == "" {
			name = fmt.Sprintf("fn_%d", fn.Address)
		}
		retList := make([]string, len(fn.RetIPs))
		for i, rip := range fn.RetIPs {
			retList[i] = strconv.Itoa(rip)
		}
		flags := ""
		if fn.IsExported || exportSet[fn.Name] {
			flags += " exported=true"
		}
		if fn.IsService || serviceSet[fn.Name] {
			flags += " service=true"
		}
		if fn.Variadic {
			flags += " variadic=true"
		}
		fmt.Fprintf(&b, "// @fn %s addr=%d end=%d arity=%d locals=%d retIPs=[%s]%s\n",
			name, fn.Address, fn.EndAddress, fn.Arity, fn.Locals, strings.Join(retList, ","), flags)

		paramCount := fn.Arity
		if fn.Variadic {
			paramCount++
		}
		params := make([]string, 0, paramCount)
		for i := 0; i < fn.Arity; i++ {
			params = append(params, formatLocalName(&fn, i))
		}
		if fn.Variadic {
			params = append(params, "..."+formatLocalName(&fn, fn.Arity))
		}
		fmt.Fprintf(&b, "fn %s(%s) {\n", name, strings.Join(params, ", "))

		var fnInsts []DisasmInstruction
		for _, inst := range d.Instructions {
			if skipJumpAt[inst.IP] {
				continue
			}
			if innermostFuncIdx(d.Functions, inst.IP) == fi {
				fnInsts = append(fnInsts, inst)
			}
		}
		writeDecompBody(&b, fnInsts, d.Constants, fnNamesByAddr, &fn, true, "  ")
		b.WriteString("}\n\n")
	}

	if len(mainInsts) > 0 {
		b.WriteString("// @main\n")
		writeDecompBody(&b, mainInsts, d.Constants, fnNamesByAddr, nil, false, "")
		b.WriteByte('\n')
	}

	return strings.TrimRight(b.String(), "\n") + "\n"
}

func innermostFuncIdx(funcs []DisasmFunction, ip int) int {
	best := -1
	bestSpan := 0
	for i := range funcs {
		if ip >= funcs[i].Address && ip < funcs[i].EndAddress {
			span := funcs[i].EndAddress - funcs[i].Address
			if best == -1 || span < bestSpan {
				best = i
				bestSpan = span
			}
		}
	}
	return best
}

func formatLocalName(fn *DisasmFunction, slot int) string {
	if fn != nil && slot >= 0 && slot < len(fn.LocalNames) && fn.LocalNames[slot] != "" {
		return fn.LocalNames[slot]
	}
	if fn != nil && slot >= 0 && (slot < fn.Arity || (fn.Variadic && slot == fn.Arity)) {
		return fmt.Sprintf("arg%d", slot)
	}
	return fmt.Sprintf("local_%d", slot)
}

type decompStackItem struct {
	expr string
	pure bool
}

func stripOuterParens(expr string) string {
	expr = strings.TrimSpace(expr)
	for len(expr) >= 2 && expr[0] == '(' && expr[len(expr)-1] == ')' {
		depth := 0
		wrapsAll := true
		inStr := false
		escaped := false
		for i := 0; i < len(expr); i++ {
			ch := expr[i]
			if inStr {
				if escaped {
					escaped = false
				} else if ch == '\\' {
					escaped = true
				} else if ch == '"' {
					inStr = false
				}
				continue
			}
			if ch == '"' {
				inStr = true
				continue
			}
			if ch == '(' {
				depth++
			} else if ch == ')' {
				depth--
				if depth == 0 && i < len(expr)-1 {
					wrapsAll = false
					break
				}
			}
		}
		if !wrapsAll || depth != 0 {
			break
		}
		expr = strings.TrimSpace(expr[1 : len(expr)-1])
	}
	return expr
}

func simplifyDoubleNegation(expr string) string {
	for {
		s := stripOuterParens(expr)
		if !strings.HasPrefix(s, "!") {
			return s
		}
		inner := stripOuterParens(s[1:])
		if !strings.HasPrefix(inner, "!") {
			return s
		}
		expr = stripOuterParens(inner[1:])
	}
}

func findTopLevelOp(expr string, ops []string) (int, string) {
	depth := 0
	inStr := false
	escaped := false
	for i := 0; i < len(expr); i++ {
		ch := expr[i]
		if inStr {
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				inStr = false
			}
			continue
		}
		switch ch {
		case '"':
			inStr = true
		case '(', '[', '{':
			depth++
		case ')', ']', '}':
			depth--
		}
		if depth != 0 {
			continue
		}
		for _, op := range ops {
			if strings.HasPrefix(expr[i:], op) {
				// Avoid matching single '<' or '>' as part of '<=' or '>='.
				if (op == "<" || op == ">") && i+1 < len(expr) && expr[i+1] == '=' {
					continue
				}
				return i, op
			}
		}
	}
	return -1, ""
}

func negateCondition(expr string) string {
	s := simplifyDoubleNegation(expr)
	if strings.HasPrefix(s, "!") {
		inner := stripOuterParens(s[1:])
		if idx, _ := findTopLevelOp(inner, []string{" && ", " || "}); idx < 0 {
			return simplifyDoubleNegation(inner)
		}
		return simplifyDoubleNegation(inner)
	}
	if idx, _ := findTopLevelOp(s, []string{" && ", " || "}); idx < 0 {
		cmpOps := []string{" == ", " != ", " <= ", " >= ", " < ", " > "}
		if opIdx, op := findTopLevelOp(s, cmpOps); opIdx >= 0 {
			flip := map[string]string{
				" == ": " != ",
				" != ": " == ",
				" < ":  " >= ",
				" <= ": " > ",
				" > ":  " <= ",
				" >= ": " < ",
			}[op]
			lhs := stripOuterParens(s[:opIdx])
			rhs := stripOuterParens(s[opIdx+len(op):])
			return lhs + flip + rhs
		}
	}
	if strings.Contains(s, " ") {
		return "!(" + s + ")"
	}
	return "!" + s
}

func writeDecompBody(b *strings.Builder, insts []DisasmInstruction, consts []DisasmConstant, fnNames map[int]string, fn *DisasmFunction, isFunc bool, indent string) {
	// Collect non-fallthrough jump targets inside this block for Lxxxx: labels.
	labels := make(map[int]bool)
	for i, inst := range insts {
		if len(inst.Operands) != 1 {
			continue
		}
		switch inst.Opcode {
		case "JUMP", "JUMP_IF_FALSE", "TRY_PUSH":
			target := inst.IP + 2 + inst.Operands[0]
			if i+1 < len(insts) && insts[i+1].IP == target && inst.Opcode == "JUMP" {
				continue
			}
			labels[target] = true
		}
	}

	// Detect unreachable compiler-emitted trailing `CONST nil; RETURN` at the end of a function.
	deadTailStart := -1
	if isFunc && len(insts) >= 3 {
		last := insts[len(insts)-1]
		prev := insts[len(insts)-2]
		before := insts[len(insts)-3]
		isNilConst := prev.Opcode == "CONST" && len(prev.Operands) == 1 &&
			prev.Operands[0] >= 0 && prev.Operands[0] < len(consts) && consts[prev.Operands[0]].Type == "nil"
		if isNilConst && last.Opcode == "RETURN" &&
			(before.Opcode == "RETURN" || before.Opcode == "JUMP") &&
			!labels[prev.IP] && !labels[last.IP] {
			deadTailStart = len(insts) - 2
		}
	}

	var stack []decompStackItem
	popItem := func() decompStackItem {
		if len(stack) == 0 {
			return decompStackItem{expr: "<pop>", pure: false}
		}
		v := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		return v
	}
	pop := func() string {
		return popItem().expr
	}
	popN := func(n int) []string {
		if n <= 0 {
			return nil
		}
		out := make([]string, n)
		for i := n - 1; i >= 0; i-- {
			out[i] = pop()
		}
		return out
	}
	constRepr := func(idx int) string {
		if idx < 0 || idx >= len(consts) {
			return fmt.Sprintf("const[%d]", idx)
		}
		c := consts[idx]
		if c.Type == "string" {
			return quoteJSON(c.Value)
		}
		return c.Value
	}
	constRaw := func(idx int) string {
		if idx < 0 || idx >= len(consts) {
			return fmt.Sprintf("const_%d", idx)
		}
		return consts[idx].Value
	}
	localName := func(slot int) string {
		return formatLocalName(fn, slot)
	}
	fnName := func(addr int) string {
		if n, ok := fnNames[addr]; ok && n != "" {
			return n
		}
		return fmt.Sprintf("fn_%d", addr)
	}

	binOp := func(sym string) {
		rhs := popItem()
		lhs := popItem()
		stack = append(stack, decompStackItem{
			expr: fmt.Sprintf("(%s %s %s)", lhs.expr, sym, rhs.expr),
			pure: lhs.pure && rhs.pure,
		})
	}

	for i, inst := range insts {
		if labels[inst.IP] {
			fmt.Fprintf(b, "%sL%04d:\n", indent, inst.IP)
		}

		var opParts []string
		opParts = append(opParts, inst.Opcode)
		for _, ov := range inst.Operands {
			opParts = append(opParts, strconv.Itoa(ov))
		}
		ann := fmt.Sprintf("%04d: %s", inst.IP, strings.Join(opParts, " "))
		if inst.Line > 0 {
			ann += fmt.Sprintf(" ; line %d", inst.Line)
		}
		if inst.Comment != "" {
			ann += " ; " + inst.Comment
		}
		fmt.Fprintf(b, "%s// %s\n", indent, ann)

		if deadTailStart >= 0 && i >= deadTailStart {
			if i == len(insts)-1 {
				fmt.Fprintf(b, "%s// (unreachable implicit return)\n", indent)
			}
			continue
		}

		switch inst.Opcode {
		case "CONST":
			if len(inst.Operands) == 1 {
				stack = append(stack, decompStackItem{expr: constRepr(inst.Operands[0]), pure: true})
			}
		case "ADD":
			binOp("+")
		case "SUB":
			binOp("-")
		case "MUL":
			binOp("*")
		case "DIV":
			binOp("/")
		case "MOD":
			binOp("%")
		case "EQUAL":
			binOp("==")
		case "NOT_EQUAL":
			binOp("!=")
		case "GREATER":
			binOp(">")
		case "GREATER_EQUAL":
			binOp(">=")
		case "LESS":
			binOp("<")
		case "LESS_EQUAL":
			binOp("<=")
		case "AND":
			binOp("&&")
		case "OR":
			binOp("||")
		case "NEG":
			v := popItem()
			stack = append(stack, decompStackItem{expr: "(-" + v.expr + ")", pure: v.pure})
		case "NOT":
			v := popItem()
			stack = append(stack, decompStackItem{expr: "(!" + v.expr + ")", pure: v.pure})
		case "GET_LOCAL":
			if len(inst.Operands) == 1 {
				stack = append(stack, decompStackItem{expr: localName(inst.Operands[0]), pure: true})
			}
		case "SET_LOCAL":
			if len(inst.Operands) == 1 {
				name := localName(inst.Operands[0])
				val := stripOuterParens(pop())
				fmt.Fprintf(b, "%s%s = %s;\n", indent, name, val)
				stack = append(stack, decompStackItem{expr: name, pure: true})
			}
		case "GET_GLOBAL":
			if len(inst.Operands) == 1 {
				stack = append(stack, decompStackItem{expr: constRaw(inst.Operands[0]), pure: true})
			}
		case "DEFINE_GLOBAL":
			if len(inst.Operands) == 1 {
				fmt.Fprintf(b, "%slet %s = %s;\n", indent, constRaw(inst.Operands[0]), stripOuterParens(pop()))
			}
		case "SET_GLOBAL":
			if len(inst.Operands) == 1 {
				fmt.Fprintf(b, "%s%s = %s;\n", indent, constRaw(inst.Operands[0]), stripOuterParens(pop()))
			}
		case "GET_UPVALUE":
			if len(inst.Operands) == 1 {
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("upvalue_%d", inst.Operands[0]), pure: true})
			}
		case "SET_UPVALUE":
			if len(inst.Operands) == 1 {
				val := stripOuterParens(pop())
				name := fmt.Sprintf("upvalue_%d", inst.Operands[0])
				fmt.Fprintf(b, "%s%s = %s;\n", indent, name, val)
				stack = append(stack, decompStackItem{expr: name, pure: true})
			}
		case "FUNC", "CLOSURE":
			if len(inst.Operands) == 1 {
				stack = append(stack, decompStackItem{expr: fnName(inst.Operands[0]), pure: true})
			}
		case "CALL":
			if len(inst.Operands) == 2 {
				args := popN(inst.Operands[1])
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s(%s)", fnName(inst.Operands[0]), strings.Join(args, ", ")), pure: false})
			}
		case "CALL_VALUE":
			if len(inst.Operands) == 1 {
				args := popN(inst.Operands[0])
				callee := pop()
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s(%s)", callee, strings.Join(args, ", ")), pure: false})
			}
		case "CALL_APPLY":
			argsArr := pop()
			callee := pop()
			stack = append(stack, decompStackItem{expr: fmt.Sprintf("callApply(%s, %s)", callee, argsArr), pure: false})
		case "HOST_CALL":
			if len(inst.Operands) == 2 {
				args := popN(inst.Operands[1])
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s(%s)", constRaw(inst.Operands[0]), strings.Join(args, ", ")), pure: false})
			}
		case "NEW_ARRAY":
			if len(inst.Operands) == 1 {
				elems := popN(inst.Operands[0])
				stack = append(stack, decompStackItem{expr: "[" + strings.Join(elems, ", ") + "]", pure: true})
			}
		case "NEW_OBJECT":
			if len(inst.Operands) == 1 {
				pairs := popN(inst.Operands[0] * 2)
				items := make([]string, 0, inst.Operands[0])
				for j := 0; j+1 < len(pairs); j += 2 {
					items = append(items, pairs[j]+": "+pairs[j+1])
				}
				stack = append(stack, decompStackItem{expr: "{" + strings.Join(items, ", ") + "}", pure: true})
			}
		case "INDEX_GET", "OBJ_GET", "ARRAY_GET":
			key := popItem()
			obj := popItem()
			if inst.Opcode == "INDEX_GET" && len(inst.Operands) == 1 && inst.Operands[0] == 1 {
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s.%s", obj.expr, strings.Trim(key.expr, `"`)), pure: obj.pure && key.pure})
			} else {
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s[%s]", obj.expr, key.expr), pure: obj.pure && key.pure})
			}
		case "INDEX_SET", "OBJ_SET", "ARRAY_SET":
			val := stripOuterParens(pop())
			key := pop()
			obj := pop()
			if inst.Opcode == "INDEX_SET" && len(inst.Operands) == 1 && inst.Operands[0] == 1 {
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s.%s = %s", obj, strings.Trim(key, `"`), val), pure: false})
			} else {
				stack = append(stack, decompStackItem{expr: fmt.Sprintf("%s[%s] = %s", obj, key, val), pure: false})
			}
		case "POP":
			if len(stack) > 0 {
				item := popItem()
				if !item.pure {
					fmt.Fprintf(b, "%s%s;\n", indent, stripOuterParens(item.expr))
				}
			}
		case "PRINT":
			fmt.Fprintf(b, "%sprint(%s);\n", indent, stripOuterParens(pop()))
		case "EMIT_EVENT":
			stack = append(stack, decompStackItem{expr: fmt.Sprintf("emitEvent(%s)", stripOuterParens(pop())), pure: false})
		case "POLL_EVENT":
			stack = append(stack, decompStackItem{expr: "pollEvent()", pure: false})
		case "ITER_ITEMS":
			stack = append(stack, decompStackItem{expr: fmt.Sprintf("iter(%s)", stripOuterParens(pop())), pure: false})
		case "SLEEP":
			fmt.Fprintf(b, "%ssleep(%s);\n", indent, stripOuterParens(pop()))
		case "YIELD":
			fmt.Fprintf(b, "%syield;\n", indent)
		case "JUMP":
			if len(inst.Operands) == 1 {
				target := inst.IP + 2 + inst.Operands[0]
				if i+1 < len(insts) && insts[i+1].IP == target {
					continue
				}
				fmt.Fprintf(b, "%sgoto L%04d;\n", indent, target)
			}
		case "JUMP_IF_FALSE":
			if len(inst.Operands) == 1 {
				cond := negateCondition(pop())
				fmt.Fprintf(b, "%sif (%s) goto L%04d;\n", indent, cond, inst.IP+2+inst.Operands[0])
			}
		case "TRY_PUSH":
			if len(inst.Operands) == 1 {
				fmt.Fprintf(b, "%stry -> catch L%04d {\n", indent, inst.IP+2+inst.Operands[0])
			}
		case "TRY_POP":
			fmt.Fprintf(b, "%s} // end try\n", indent)
		case "RETURN":
			if len(stack) > 0 {
				fmt.Fprintf(b, "%sreturn %s;\n", indent, stripOuterParens(pop()))
			} else {
				fmt.Fprintf(b, "%sreturn nil;\n", indent)
			}
		case "HALT":
			fmt.Fprintf(b, "%shalt;\n", indent)
		}
	}
}
