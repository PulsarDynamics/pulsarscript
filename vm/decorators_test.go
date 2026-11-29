package vm

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestVariadicFunctionAndCallApply(t *testing.T) {
	// fn0 (addr 2): variadic (arity=1, locals=2): returns [a, rest]
	// main (addr 11): calls callApply(fn0, [10, 20, 30]), prints result
	mod := Module{
		Version: BytecodeVersion,
		Constants: []Value{
			Number(10),
			Number(20),
			Number(30),
		},
		Code: []int{
			int(OpJump), 9, // 0..1 -> jump to 11
			// fn0 @ 2:
			int(OpGetLocal), 0, // 2..3
			int(OpGetLocal), 1, // 4..5
			int(OpNewArray), 2, // 6..7
			int(OpReturn),   // 8
			int(OpConst), 0, // 9..10 (unreachable pad)
			// main @ 11:
			int(OpFunc), 2, // 11..12
			int(OpConst), 0, // 13..14
			int(OpConst), 1, // 15..16
			int(OpConst), 2, // 17..18
			int(OpNewArray), 3, // 19..20
			int(OpCallApply), // 21
			int(OpPrint),     // 22
			int(OpHalt),      // 23
		},
		Functions: map[int]FunctionInfo{
			2: {Name: "collect", Address: 2, Arity: 1, Locals: 2, Variadic: true},
		},
	}
	if err := VerifyModule(mod); err != nil {
		t.Fatalf("VerifyModule failed: %v", err)
	}
	var out []string
	vm := NewVM(mod, HostCallbacks{
		Print: func(v Value) { out = append(out, v.String()) },
	})
	if err := vm.Run(); err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if len(out) != 1 || out[0] != "[10, [20, 30]]" {
		t.Fatalf("got %v, want [\"[10, [20, 30]]\"]", out)
	}
}

func TestCallApplyErrors(t *testing.T) {
	tooMany := make([]Value, 256)
	for i := range tooMany {
		tooMany[i] = Number(float64(i))
	}
	mod := Module{
		Version: BytecodeVersion,
		Constants: []Value{
			Array(tooMany),
			String("not-a-fn"),
		},
		Code: []int{
			int(OpJump), 3,
			int(OpConst), 1, int(OpReturn), // fn @ 2
			int(OpFunc), 2,
			int(OpConst), 0,
			int(OpCallApply),
			int(OpHalt),
		},
		Functions: map[int]FunctionInfo{
			2: {Name: "f", Address: 2, Arity: 0, Locals: 1, Variadic: true},
		},
	}
	vm := NewVM(mod, HostCallbacks{})
	err := vm.Run()
	if err == nil || !strings.Contains(err.Error(), "255") {
		t.Fatalf("expected >255 args error, got %v", err)
	}
}

func TestVariadicHandlerAndEventDispatch(t *testing.T) {
	// fn @ 2: variadic (arity=0, locals=1) -> returns args array
	// ev0 @ 6: variadic (arity=0, locals=1) -> prints args array
	// ev1 @ 11: variadic (arity=1, locals=2) -> prints [arg0, rest]
	// top-level @ 19: registerHandler("h", fn), on("e0", ev0), on("e1", ev1), halt
	mod := Module{
		Version: BytecodeVersion,
		Constants: []Value{
			String("h"),
			String("registerHandler"),
			String("e0"),
			String("e1"),
			String("on"),
		},
		Code: []int{
			int(OpJump), 18, // 0..1 -> jump to 20
			// fn @ 2:
			int(OpGetLocal), 0,
			int(OpReturn),
			int(OpPop), // 5 pad
			// ev0 @ 6:
			int(OpGetLocal), 0,
			int(OpPrint),
			int(OpConst), 0,
			int(OpReturn),
			// ev1 @ 12:
			int(OpGetLocal), 0,
			int(OpGetLocal), 1,
			int(OpNewArray), 2,
			int(OpPrint),
			int(OpReturn),
			// top-level @ 20:
			int(OpConst), 0,
			int(OpClosure), 2,
			int(OpHostCall), 1, 2,
			int(OpPop),
			int(OpConst), 2,
			int(OpClosure), 6,
			int(OpHostCall), 4, 2,
			int(OpPop),
			int(OpConst), 3,
			int(OpClosure), 12,
			int(OpHostCall), 4, 2,
			int(OpPop),
			int(OpHalt),
		},
		Functions: map[int]FunctionInfo{
			2:  {Name: "h", Address: 2, Arity: 0, Locals: 1, Variadic: true},
			6:  {Name: "ev0", Address: 6, Arity: 0, Locals: 1, Variadic: true},
			12: {Name: "ev1", Address: 12, Arity: 1, Locals: 2, Variadic: true},
		},
	}
	if err := VerifyModule(mod); err != nil {
		t.Fatalf("VerifyModule failed: %v", err)
	}
	var out []string
	vm := NewVM(mod, HostCallbacks{
		Print: func(v Value) { out = append(out, v.String()) },
	})
	if err := vm.Run(); err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	res, err := vm.DispatchHandler("h", []Value{Number(1), String("two")})
	if err != nil {
		t.Fatalf("DispatchHandler failed: %v", err)
	}
	if res.String() != `[1, "two"]` {
		t.Fatalf("handler returned %s, want [1, \"two\"]", res.String())
	}
	if err := vm.DispatchEvent("e0", String("payload0")); err != nil {
		t.Fatalf("DispatchEvent e0 failed: %v", err)
	}
	if err := vm.DispatchEvent("e1", String("payload1")); err != nil {
		t.Fatalf("DispatchEvent e1 failed: %v", err)
	}
	if len(out) != 2 || out[0] != `["payload0"]` || out[1] != `["payload1", []]` {
		t.Fatalf("event outputs = %v", out)
	}
}

func TestCallApplyAcrossAsyncSuspendAndSleep(t *testing.T) {
	// inner(path) @ 2: returns fsRead(path)
	// wrapper(...args) @ 8: sleep(1), then callApply(inner, args)
	mod := Module{
		Version: BytecodeVersion,
		Constants: []Value{
			String("fsRead"),
			Number(1),
			String("sleep"),
			String("/doc.txt"),
		},
		Code: []int{
			int(OpJump), 19, // 0..1 -> jump to 21
			// inner @ 2:
			int(OpGetLocal), 0, // 2..3
			int(OpHostCall), 0, 1, // 4..6 (fsRead)
			int(OpReturn), // 7
			// wrapper @ 8:
			int(OpConst), 1, // 8..9 (1ms)
			int(OpSleep),   // 10
			int(OpFunc), 2, // 11..12 (inner)
			int(OpGetLocal), 0, // 13..14 (args)
			int(OpCallApply), // 15
			int(OpReturn),    // 16
			int(OpHalt),      // 17
			int(OpHalt),      // 18
			int(OpHalt),      // 19
			int(OpHalt),      // 20
			// main @ 21:
			int(OpFunc), 8,
			int(OpConst), 3,
			int(OpNewArray), 1,
			int(OpCallApply),
			int(OpPrint),
			int(OpHalt),
		},
		Functions: map[int]FunctionInfo{
			2: {Name: "inner", Address: 2, Arity: 1, Locals: 1},
			8: {Name: "wrapper", Address: 8, Arity: 0, Locals: 1, Variadic: true},
		},
	}
	if err := VerifyModule(mod); err != nil {
		t.Fatalf("VerifyModule failed: %v", err)
	}
	var out []string
	vm := NewVM(mod, HostCallbacks{
		Print: func(v Value) { out = append(out, v.String()) },
		HostCall: func(name string, args []Value) (Value, error) {
			if name == "fsRead" {
				return Value{}, ErrSuspended
			}
			return Nil(), nil
		},
	})

	err := vm.RunWithBudget(1000, time.Second)
	if !errors.Is(err, ErrYielded) {
		t.Fatalf("expected ErrYielded from sleep, got %v", err)
	}
	time.Sleep(5 * time.Millisecond)
	err = vm.RunWithBudget(1000, time.Second)
	if !errors.Is(err, ErrSuspended) {
		t.Fatalf("expected ErrSuspended from fsRead inside callApply, got %v", err)
	}
	if err := vm.ResumeAsync(String("loaded-ok"), nil); err != nil {
		t.Fatalf("ResumeAsync failed: %v", err)
	}
	if err := vm.ContinueWithBudget(1000, time.Second); err != nil {
		t.Fatalf("ContinueWithBudget failed: %v", err)
	}
	if len(out) != 1 || out[0] != "loaded-ok" {
		t.Fatalf("got out=%v, want [loaded-ok]", out)
	}
}
