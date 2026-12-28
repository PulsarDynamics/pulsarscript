package vm

import (
	"errors"
	"strings"
	"testing"
)

func TestHooksBeforeAfterReplaceAndPriority(t *testing.T) {
	targetSrc := strings.Join([]string{
		`function add(a, b) {`,
		`  return a + b;`,
		`}`,
		`function formatResult(v) {`,
		`  return "val=" + string(v);`,
		`}`,
		`function calc(a, b) {`,
		`  return formatResult(add(a, b));`,
		`}`,
		`registerHandler("calc", calc);`,
		`registerHandler("add", add);`,
	}, "\n")
	targetMod := compileDebugModule(t, targetSrc)

	// 1. Unhooked baseline.
	vmBase := NewVM(targetMod, HostCallbacks{})
	if err := vmBase.Run(); err != nil {
		t.Fatalf("baseline Run: %v", err)
	}
	res, err := vmBase.DispatchHandler("calc", []Value{Number(2), Number(2)})
	if err != nil || res.String() != "val=4" {
		t.Fatalf("baseline calc(2,2) = (%q, %v), want val=4", res.String(), err)
	}

	// 2. Declarative after hook on internal helper `add`: 2+2 -> 69.
	vmAfter := NewVM(targetMod, HostCallbacks{})
	if err := vmAfter.Run(); err != nil {
		t.Fatalf("vmAfter Run: %v", err)
	}
	if err := vmAfter.AddHook(FunctionHook{
		ID:             "h-override",
		TargetName:     "add",
		Point:          HookAfter,
		HasReturnValue: true,
		ReturnValue:    Number(69),
	}); err != nil {
		t.Fatalf("AddHook: %v", err)
	}
	res, err = vmAfter.DispatchHandler("calc", []Value{Number(2), Number(2)})
	if err != nil || res.String() != "val=69" {
		t.Fatalf("after-hook calc(2,2) = (%q, %v), want val=69", res.String(), err)
	}

	// 3. Before hook modifying args + after hook script chaining with priority order.
	beforeMod := compileDebugModule(t, `
function hook(args) {
  return [args[0] + 10, args[1]];
}
`)
	afterMod1 := compileDebugModule(t, `
function hook(ret, args) {
  return ret * 2;
}
`)
	afterMod2 := compileDebugModule(t, `
function hook(ret) {
  return ret + 1;
}
`)
	vmChain := NewVM(targetMod, HostCallbacks{})
	if err := vmChain.Run(); err != nil {
		t.Fatal(err)
	}
	if err := vmChain.AddHook(FunctionHook{ID: "b1", TargetName: "add", Point: HookBefore, Priority: 10, HookModule: &beforeMod}); err != nil {
		t.Fatal(err)
	}
	if err := vmChain.AddHook(FunctionHook{ID: "a2", TargetName: "add", Point: HookAfter, Priority: 20, HookModule: &afterMod2}); err != nil {
		t.Fatal(err)
	}
	if err := vmChain.AddHook(FunctionHook{ID: "a1", TargetName: "add", Point: HookAfter, Priority: 10, HookModule: &afterMod1}); err != nil {
		t.Fatal(err)
	}
	// add(2,2) -> before makes (12,2) -> 14 -> a1 (*2) 28 -> a2 (+1) 29.
	res, err = vmChain.DispatchHandler("calc", []Value{Number(2), Number(2)})
	if err != nil || res.String() != "val=29" {
		t.Fatalf("chained hook calc(2,2) = (%q, %v), want val=29", res.String(), err)
	}

	// 4. Hook on exported handler directly via DispatchHandler.
	if err := vmChain.AddHook(FunctionHook{
		ID:             "h-direct",
		TargetName:     "add",
		Point:          HookAfter,
		Priority:       100,
		HasReturnValue: true,
		ReturnValue:    Number(777),
	}); err != nil {
		t.Fatal(err)
	}
	res, err = vmChain.DispatchHandler("add", []Value{Number(1), Number(1)})
	if err != nil || res.Number() != 777 {
		t.Fatalf("direct handler hook add(1,1) = (%v, %v), want 777", res, err)
	}

	// 5. RemoveHook restores behavior.
	if !vmAfter.RemoveHook("h-override") {
		t.Fatal("RemoveHook returned false")
	}
	res, err = vmAfter.DispatchHandler("calc", []Value{Number(2), Number(2)})
	if err != nil || res.String() != "val=4" {
		t.Fatalf("after RemoveHook calc(2,2) = (%q, %v), want val=4", res.String(), err)
	}
}

func TestHooksReplaceOrigNoRecursionAndSpecificReturnIP(t *testing.T) {
	src := strings.Join([]string{
		`function fact(n) {`,
		`  if (n <= 1) { return 1; }`,
		`  return n * fact(n - 1);`,
		`}`,
		`function pick(flag) {`,
		`  if (flag) { return 10; }`,
		`  return 20;`,
		`}`,
		`registerHandler("fact", fact);`,
		`registerHandler("pick", pick);`,
	}, "\n")
	mod := compileDebugModule(t, src)

	// Replace hook calling orig(args) on recursive function must not loop infinitely.
	replaceMod := compileDebugModule(t, `
function hook(orig, args) {
  return callApply(orig, args) + 100;
}
`)
	vm := NewVM(mod, HostCallbacks{})
	if err := vm.Run(); err != nil {
		t.Fatal(err)
	}
	if err := vm.AddHook(FunctionHook{
		ID:         "rep-fact",
		TargetName: "fact",
		Point:      HookReplace,
		HookModule: &replaceMod,
	}); err != nil {
		t.Fatal(err)
	}
	res, err := vm.DispatchHandler("fact", []Value{Number(4)})
	if err != nil || res.Number() != 124 {
		t.Fatalf("replace fact(4) = (%v, %v), want 124 (24+100)", res, err)
	}

	// Specific ReturnIP matching only the first OpReturn of pick.
	d := DisassembleStructured(mod)
	var pickRetIPs []int
	for _, fn := range d.Functions {
		if fn.Name == "pick" {
			pickRetIPs = fn.RetIPs
		}
	}
	if len(pickRetIPs) < 2 {
		t.Fatalf("expected 2 retIPs in pick, got %v", pickRetIPs)
	}
	if err := vm.AddHook(FunctionHook{
		ID:             "ret-first",
		TargetName:     "pick",
		ReturnIP:       pickRetIPs[0],
		Point:          HookAfter,
		HasReturnValue: true,
		ReturnValue:    Number(999),
	}); err != nil {
		t.Fatal(err)
	}
	rTrue, err := vm.DispatchHandler("pick", []Value{Bool(true)})
	if err != nil || rTrue.Number() != 999 {
		t.Fatalf("pick(true) = (%v, %v), want 999", rTrue, err)
	}
	rFalse, err := vm.DispatchHandler("pick", []Value{Bool(false)})
	if err != nil || rFalse.Number() != 20 {
		t.Fatalf("pick(false) = (%v, %v), want 20", rFalse, err)
	}
}

func TestHookEnforcesSharedStepBudget(t *testing.T) {
	targetMod := compileDebugModule(t, `
function ping() { return 1; }
registerHandler("ping", ping);
`)
	spinMod := compileDebugModule(t, `
function hook(ret) {
  var i = 0;
  while (true) {
    i = i + 1;
  }
  return ret;
}
`)
	vm := NewVM(targetMod, HostCallbacks{})
	if err := vm.Run(); err != nil {
		t.Fatal(err)
	}
	if err := vm.AddHook(FunctionHook{
		ID:         "spin",
		TargetName: "ping",
		Point:      HookAfter,
		HookModule: &spinMod,
	}); err != nil {
		t.Fatal(err)
	}
	_, err := vm.DispatchHandlerWithBudget("ping", nil, 200, 0)
	if !errors.Is(err, ErrStepBudgetExceeded) {
		t.Fatalf("expected ErrStepBudgetExceeded, got %v", err)
	}
}
