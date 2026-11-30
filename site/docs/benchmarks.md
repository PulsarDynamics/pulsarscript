# PulsarScript Benchmarks & Reproduction Methodology

All performance numbers published on the PulsarScript website come from **`vm/bench_test.go`** and are recorded in **`docs/benchmarks-baseline.json`** (machine-readable at `/schemas/benchmarks.json`).

---

## 1. Baseline Environment

- **Recorded**: `2026-11-24`
- **Hardware / OS**: `darwin/arm64` — **Apple M1 Pro**
- **SPEC / Bytecode baseline**: `SPEC v1.0`, `vm/bench_test.go` (originally recorded at runtime v1.2.0 / Bytecode v3; Go VM CoW persistence and dispatch path unchanged in v1.3.0 / Bytecode v4)
- **Go toolchain**: Go 1.24+ (`vm/go.mod`)
- **Compiler**: `bun run ../compile.ts -s` (invoked automatically by `compileSourceForBench` in `vm/bench_test.go`)

---

## 2. How to Reproduce Locally

Run the Go VM benchmark suite with memory allocation tracking:

```bash
cd vm && go test -bench=. -benchmem -benchtime=200ms ./...
```

Verify the RPC budget enforcement tests (`TestRPCBudgetBenchmarks`, validating 12k/20k array builds, 10k object builds, 50k string indexing, and 200-entry directory sorting inside `RPCVMConfig()`'s 250,000-step / 1,500 ms / 16 MiB cage):

```bash
cd vm && go test -v -run TestRPCBudgetBenchmarks ./...
```

Run the full dual-runtime conformance suite (TypeScript interpreter, Go VM, and Go WASM VM):

```bash
bun run conformance -- --require-vm --require-wasm
```

---

## 3. Baseline Results (`docs/benchmarks-baseline.json`)

| Benchmark | `ns/op` | Measured Time | `B/op` | `allocs/op` | Notes / Target |
| --- | --- | --- | --- | --- | --- |
| `BenchmarkHandlerDispatch` | `202.8` | `201.3–202.8 ns/op` | `0 B/op` | `0` | Zero-alloc hot RPC closure dispatch |
| `BenchmarkFileManagerListSort` | `526,301` | `~0.51–0.53 ms` | `164,091 B/op` | `433` | `133.4` steps/entry (target: `<= 140` steps/entry for 200 entries) |
| `BenchmarkArrayBuild20k` | `11,392,246` | `~10.72–11.39 ms` | `19,844,034 B/op` | `60,033` | Down from ~2,200 ms pre-v1.0 quadratic whole-array copies |
| `BenchmarkObjectBuild10k` | `6,365,786` | `~6.09–6.37 ms` | `9,349,208 B/op` | `30,084` | Down from ~2,900 ms pre-v1.0 quadratic whole-object copies |
| `BenchmarkStringWalk50k` | `10,668,984` | `~10.09–10.67 ms` | `70,480 B/op` | `14` | Sequential UTF-8 code-point indexing via O(1) cursor cache |
| `BenchmarkFib20` | `2,448,244` | `~2.45–2.47 ms` | `15,824 B/op` | `9` | 21,891 recursive frames inside 256-frame call depth |
| `BenchmarkTightLoop10k` | `1,583,921` | `~1.57–1.58 ms` | `12,048 B/op` | `8` | Interpreter loop throughput across 10,000 iterations |
| `BenchmarkStringBuild` | `287,471` | `~248–287 µs` | `542,325 B/op` | `1,007` | 1,000 string concatenations with byte-cap accounting |

---

## 4. Why Copy-on-Write (CoW) Matters

Under D15 value-snapshot semantics, assigning `var snapshot = obj;` guarantees `snapshot` cannot observe later writes to `obj`. Before v1.0, mutating an array or object cloned the entire backing slice/map on every indexed write (`O(N)` per write, `O(N^2)` in a loop of length `N`).

The Go VM (`vm/cow.go`) replaces eager full clones with Conchon–Filliâtre Copy-on-Write persistent handles (`pArray` and `pObject`):
- Unshared linear updates (`a[len(a)] = v`, `o[k] = v`) mutate the unique handle in place in `O(1)` amortized time.
- When a prior snapshot shares the handle, the diff trail records the single changed slot/key so both snapshots remain isolated without copying the whole container.
- All CoW updates remain fully bounded by `MaxCollectionLen`, `MaxHeapCount`, and `MaxMemoryBytes`.
