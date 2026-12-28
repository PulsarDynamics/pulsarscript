package vm

import (
	"errors"
	"fmt"
	"sort"
	"time"
)

// HookPoint identifies where a FunctionHook intercepts a target function.
type HookPoint string

const (
	HookBefore  HookPoint = "before"
	HookAfter   HookPoint = "after"
	HookReplace HookPoint = "replace"
)

// FunctionHook describes a runtime hook attached to a function inside a VM.
type FunctionHook struct {
	ID             string
	TargetAddr     int
	TargetName     string
	ReturnIP       int // optional: for after hooks, <= 0 matches any OpReturn of the function
	Point          HookPoint
	Priority       int
	HasReturnValue bool
	ReturnValue    Value
	HookModule     *Module
}

type registeredHook struct {
	hook FunctionHook
	seq  uint64
}

type hookKey struct {
	id         string
	targetAddr int
}

// AddHook validates and attaches a runtime function hook to the VM.
func (vm *VM) AddHook(h FunctionHook) error {
	switch h.Point {
	case HookBefore, HookAfter, HookReplace:
	default:
		return fmt.Errorf("invalid hook point %q (must be before, after, or replace)", h.Point)
	}
	if h.ID == "" {
		return errors.New("hook id is required")
	}
	if h.TargetName != "" {
		fn, ok := vm.findFunctionByName(h.TargetName)
		if !ok {
			return fmt.Errorf("hook target function %q not found in module", h.TargetName)
		}
		h.TargetAddr = fn.Address
	} else {
		fn, ok := vm.module.Functions[h.TargetAddr]
		if !ok {
			return fmt.Errorf("hook target address %d not found in module functions", h.TargetAddr)
		}
		h.TargetName = fn.Name
	}
	if !h.HasReturnValue && h.HookModule == nil {
		return errors.New("hook requires either a return value or a hook module")
	}
	if h.HookModule != nil {
		if err := VerifyModule(*h.HookModule); err != nil {
			return fmt.Errorf("invalid hook module: %w", err)
		}
		if _, ok := h.HookModule.FunctionsByName["hook"]; !ok {
			found := false
			for _, fn := range h.HookModule.Functions {
				if fn.Name == "hook" {
					found = true
					break
				}
			}
			if !found {
				return errors.New("hook module must define a function named \"hook\"")
			}
		}
		// Freeze module constants so shared hook modules cannot be mutated.
		for _, c := range h.HookModule.Constants {
			if c.kind == kindArray && c.arr != nil {
				c.arr.frozen = true
			} else if c.kind == kindObject && c.obj != nil {
				c.obj.frozen = true
			}
		}
	}

	if vm.hooks == nil {
		vm.hooks = make(map[int][]registeredHook)
	}
	// Replace existing hook with the same ID if present.
	for addr, list := range vm.hooks {
		for i := len(list) - 1; i >= 0; i-- {
			if list[i].hook.ID == h.ID {
				list = append(list[:i], list[i+1:]...)
			}
		}
		if len(list) == 0 {
			delete(vm.hooks, addr)
		} else {
			vm.hooks[addr] = list
		}
	}

	vm.hookSeq++
	list := append(vm.hooks[h.TargetAddr], registeredHook{hook: h, seq: vm.hookSeq})
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].hook.Priority != list[j].hook.Priority {
			return list[i].hook.Priority < list[j].hook.Priority
		}
		if list[i].seq != list[j].seq {
			return list[i].seq < list[j].seq
		}
		return list[i].hook.ID < list[j].hook.ID
	})
	vm.hooks[h.TargetAddr] = list
	return nil
}

// RemoveHook removes a hook by ID, reporting whether it existed.
func (vm *VM) RemoveHook(id string) bool {
	if len(vm.hooks) == 0 {
		return false
	}
	removed := false
	for addr, list := range vm.hooks {
		for i := len(list) - 1; i >= 0; i-- {
			if list[i].hook.ID == id {
				list = append(list[:i], list[i+1:]...)
				removed = true
			}
		}
		if len(list) == 0 {
			delete(vm.hooks, addr)
		} else {
			vm.hooks[addr] = list
		}
	}
	if len(vm.hooks) == 0 {
		vm.hooks = nil
	}
	return removed
}

// ClearHooks removes all hooks from the VM.
func (vm *VM) ClearHooks() {
	vm.hooks = nil
	vm.activeHooks = nil
}

// Hooks returns a copy of all registered hooks across all targets.
func (vm *VM) Hooks() []FunctionHook {
	if len(vm.hooks) == 0 {
		return nil
	}
	var out []FunctionHook
	addrs := make([]int, 0, len(vm.hooks))
	for addr := range vm.hooks {
		addrs = append(addrs, addr)
	}
	sort.Ints(addrs)
	for _, addr := range addrs {
		for _, rh := range vm.hooks[addr] {
			out = append(out, rh.hook)
		}
	}
	return out
}

// TopOfStack returns the value at the top of the VM stack, if non-empty.
func (vm *VM) TopOfStack() (Value, bool) {
	if len(vm.stack) == 0 {
		return Nil(), false
	}
	return vm.stack[len(vm.stack)-1], true
}

func (vm *VM) isHookActive(id string, targetAddr int) bool {
	if len(vm.activeHooks) == 0 {
		return false
	}
	return vm.activeHooks[hookKey{id: id, targetAddr: targetAddr}] > 0
}

func (vm *VM) enterHook(id string, targetAddr int) {
	if vm.activeHooks == nil {
		vm.activeHooks = make(map[hookKey]int)
	}
	vm.activeHooks[hookKey{id: id, targetAddr: targetAddr}]++
}

func (vm *VM) exitHook(id string, targetAddr int) {
	k := hookKey{id: id, targetAddr: targetAddr}
	if vm.activeHooks[k] <= 1 {
		delete(vm.activeHooks, k)
	} else {
		vm.activeHooks[k]--
	}
}

func (vm *VM) collectActiveHooks(targetAddr int) (before, replace, after []FunctionHook) {
	list := vm.hooks[targetAddr]
	for _, rh := range list {
		if vm.isHookActive(rh.hook.ID, targetAddr) {
			continue
		}
		switch rh.hook.Point {
		case HookBefore:
			before = append(before, rh.hook)
		case HookReplace:
			replace = append(replace, rh.hook)
		case HookAfter:
			after = append(after, rh.hook)
		}
	}
	return before, replace, after
}

func (vm *VM) remainingHookBudget() (remSteps int, remDur time.Duration, remMem int64, remHeap int, remCalls int, err error) {
	callLimit := vm.maxCalls
	if callLimit <= 0 {
		callLimit = maxCallDepth
	}
	remCalls = callLimit - len(vm.frames) - 1
	if remCalls <= 0 {
		return 0, 0, 0, 0, 0, errors.New("call stack overflow")
	}

	if vm.budgetActive {
		if vm.activeMaxStp > 0 {
			remSteps = vm.activeMaxStp - vm.activeSteps
			if remSteps <= 0 {
				return 0, 0, 0, 0, 0, ErrStepBudgetExceeded
			}
		} else {
			remSteps = -1
		}
		if vm.activeMaxDur > 0 && !vm.activeStart.IsZero() {
			remDur = vm.activeMaxDur - time.Since(vm.activeStart)
			if remDur <= 0 {
				return 0, 0, 0, 0, 0, ErrTimeBudgetExceeded
			}
		} else {
			remDur = -1
		}
	} else {
		if vm.maxSteps > 0 {
			remSteps = vm.maxSteps
		} else {
			remSteps = -1
		}
		if vm.maxDuration > 0 {
			remDur = vm.maxDuration
		} else {
			remDur = -1
		}
	}

	if vm.maxMemory > 0 || vm.maxHeap > 0 {
		liveBytes, liveObjs := vm.recomputeLiveMemory()
		if vm.maxMemory > 0 {
			remMem = vm.maxMemory - liveBytes
			if remMem <= 0 {
				return 0, 0, 0, 0, 0, vm.memError(fmt.Sprintf("allocated memory %d exceeds limit of %d bytes", liveBytes, vm.maxMemory))
			}
		} else {
			remMem = -1
		}
		if vm.maxHeap > 0 {
			remHeap = vm.maxHeap - liveObjs
			if remHeap <= 0 {
				return 0, 0, 0, 0, 0, vm.memError(fmt.Sprintf("heap objects %d exceeds limit of %d", liveObjs, vm.maxHeap))
			}
		} else {
			remHeap = -1
		}
	} else {
		remMem = -1
		remHeap = -1
	}

	return remSteps, remDur, remMem, remHeap, remCalls, nil
}

func (vm *VM) chargeHookSteps(delta int) error {
	if delta <= 0 {
		return nil
	}
	vm.totalSteps += delta
	if vm.budgetActive {
		vm.activeSteps += delta
		if vm.activeMaxStp > 0 && vm.activeSteps > vm.activeMaxStp {
			return ErrStepBudgetExceeded
		}
		if vm.activeMaxDur > 0 && !vm.activeStart.IsZero() && time.Since(vm.activeStart) >= vm.activeMaxDur {
			return ErrTimeBudgetExceeded
		}
	}
	return nil
}

func (vm *VM) runHookModule(hook FunctionHook, targetAddr int, hookArgs []Value) (Value, error) {
	if hook.HasReturnValue {
		if err := vm.accountValue(hook.ReturnValue); err != nil {
			return Nil(), err
		}
		return hook.ReturnValue, nil
	}
	if hook.HookModule == nil {
		return Nil(), errors.New("hook module is nil")
	}

	remSteps, remDur, remMem, remHeap, remCalls, err := vm.remainingHookBudget()
	if err != nil {
		return Nil(), err
	}

	childCfg := VMConfig{
		MaxStackDepth:    vm.maxStack,
		MaxCallDepth:     remCalls,
		MaxHeapCount:     remHeap,
		MaxStringBytes:   vm.maxStringBytes,
		MaxCollectionLen: vm.maxCollectionLen,
		MaxMemoryBytes:   remMem,
		MaxSteps:         remSteps,
		MaxDuration:      remDur,
	}
	if childCfg.MaxStringBytes == 0 {
		childCfg.MaxStringBytes = -1
	}
	if childCfg.MaxCollectionLen == 0 {
		childCfg.MaxCollectionLen = -1
	}

	child := NewVMWithConfig(*hook.HookModule, vm.host, childCfg)
	// Do not allow nested host-initiated async suspension or recursive hook tables in child.
	vm.enterHook(hook.ID, targetAddr)
	defer vm.exitHook(hook.ID, targetAddr)

	childStepsCharged := 0
	syncSteps := func() error {
		delta := child.totalSteps - childStepsCharged
		childStepsCharged = child.totalSteps
		return vm.chargeHookSteps(delta)
	}
	defer func() {
		_ = syncSteps()
	}()

	if err := child.RunWithBudget(remSteps, remDur); err != nil && !errors.Is(err, ErrYielded) {
		return Nil(), err
	}
	if err := syncSteps(); err != nil {
		return Nil(), err
	}

	hookFn, ok := child.module.FunctionsByName["hook"]
	if !ok {
		for _, fn := range child.module.Functions {
			if fn.Name == "hook" {
				hookFn = fn
				ok = true
				break
			}
		}
	}
	if !ok {
		return Nil(), errors.New("hook module missing function \"hook\"")
	}

	// Trim trailing optional args so `fn hook(ret)` works as well as `fn hook(ret, args)`.
	callArgs := hookArgs
	if !hookFn.Variadic && hookFn.Arity < len(callArgs) {
		callArgs = callArgs[:hookFn.Arity]
	}

	// Recompute remaining budget after module init.
	remSteps, remDur, _, _, _, err = vm.remainingHookBudget()
	if err != nil {
		return Nil(), err
	}
	prevActive := child.budgetActive
	prevSteps := child.activeSteps
	prevMaxStp := child.activeMaxStp
	prevStart := child.activeStart
	prevMaxDur := child.activeMaxDur
	child.budgetActive = true
	child.activeSteps = 0
	child.activeMaxStp = remSteps
	child.activeStart = time.Now()
	child.activeMaxDur = remDur
	defer func() {
		child.budgetActive = prevActive
		child.activeSteps = prevSteps
		child.activeMaxStp = prevMaxStp
		child.activeStart = prevStart
		child.activeMaxDur = prevMaxDur
	}()

	child.halted = false
	child.yielded = false
	child.frames = child.frames[:0]
	child.stack = child.stack[:0]
	child.ip = len(child.module.Code)

	val, err := child.callValueSync(Function(hookFn.Address, hookFn.Name), callArgs)
	if err != nil {
		return Nil(), err
	}
	if err := syncSteps(); err != nil {
		return Nil(), err
	}
	if err := vm.accountValue(val); err != nil {
		return Nil(), err
	}
	return val, nil
}

func (vm *VM) runBeforeHooks(before []FunctionHook, targetAddr int, args []Value) ([]Value, error) {
	cur := make([]Value, len(args))
	copy(cur, args)
	for _, h := range before {
		var res Value
		var err error
		if h.HasReturnValue {
			res = h.ReturnValue
		} else {
			res, err = vm.runHookModule(h, targetAddr, []Value{Array(cur)})
			if err != nil {
				return nil, err
			}
		}
		if res.kind == kindArray {
			n := res.arrayLen()
			next := make([]Value, n)
			for i := 0; i < n; i++ {
				next[i] = res.arrayAt(i)
			}
			cur = next
		}
	}
	return cur, nil
}

func (vm *VM) runAfterHooks(after []FunctionHook, targetAddr, returnIP int, ret Value, args []Value) (Value, error) {
	cur := ret
	for _, h := range after {
		if h.ReturnIP > 0 && (returnIP < 0 || h.ReturnIP != returnIP) {
			continue
		}
		if h.HasReturnValue {
			if err := vm.accountValue(h.ReturnValue); err != nil {
				return Nil(), err
			}
			cur = h.ReturnValue
			continue
		}
		argsCopy := make([]Value, len(args))
		copy(argsCopy, args)
		next, err := vm.runHookModule(h, targetAddr, []Value{cur, Array(argsCopy)})
		if err != nil {
			return Nil(), err
		}
		cur = next
	}
	return cur, nil
}

func (vm *VM) runReplaceChain(replace []FunctionHook, callee Value, targetAddr int, args []Value) (Value, error) {
	invokeOriginal := func(callArgs []Value) (Value, error) {
		return vm.callOriginalUnhooked(callee, callArgs)
	}

	var build func(idx int) func([]Value) (Value, error)
	build = func(idx int) func([]Value) (Value, error) {
		if idx >= len(replace) {
			return invokeOriginal
		}
		h := replace[idx]
		next := build(idx + 1)
		return func(callArgs []Value) (Value, error) {
			if h.HasReturnValue {
				if err := vm.accountValue(h.ReturnValue); err != nil {
					return Nil(), err
				}
				return h.ReturnValue, nil
			}
			origFn := Value{
				kind: kindFunction,
				str:  h.TargetName,
				cl: &closure{
					fn: FunctionInfo{Name: h.TargetName, Variadic: true},
					native: func(_ *VM, passed []Value) (Value, error) {
						// If caller passed no args, reuse callArgs? No, honor explicit args passed to orig(...).
						return next(passed)
					},
				},
			}
			argsCopy := make([]Value, len(callArgs))
			copy(argsCopy, callArgs)
			return vm.runHookModule(h, targetAddr, []Value{origFn, Array(argsCopy)})
		}
	}
	return build(0)(args)
}

func (vm *VM) callOriginalUnhooked(callee Value, args []Value) (Value, error) {
	target := int(callee.num)
	// Mark every hook currently registered on target as active so calling original
	// bypasses them without re-entering any hook at the same target frame.
	var entered []string
	for _, rh := range vm.hooks[target] {
		vm.enterHook(rh.hook.ID, target)
		entered = append(entered, rh.hook.ID)
	}
	defer func() {
		for _, id := range entered {
			vm.exitHook(id, target)
		}
	}()
	return vm.callValueSync(callee, args)
}
