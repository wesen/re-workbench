// Probe (REWB-001, Step 20): three ways for a Go bench server to get what rust/rewb-wasm does, on the same work.
//
//   wasm   the browser's module (web/src/worker/wasm/rewb_wasm.wasm) unchanged, in wazero (pure Go, no cgo)
//   cgo    the same crate built natively as a static library (cargo rustc --crate-type staticlib), linked with cgo
//   go     Go's standard library: compress/bzip2 (decode only) and debug/elf
//
// Work: bz2-decode a ~4 MB file (made by the crate's own bz2 encoder), and open an ELF and list its sections.
//
// Build: CGO_LDFLAGS=-L<dir of librewb_wasm.a> go build ./rustlink;  run: rustlink <re-workbench checkout> [module.wasm]
package main

/*
#cgo LDFLAGS: -lrewb_wasm -lm -ldl -lpthread
#include <stdint.h>
#include <stddef.h>
const uint8_t* rewb_out_ptr(void);
size_t rewb_out_len(void);
uint32_t rewb_codec(uint32_t codec, uint32_t mode, const uint8_t* ptr, size_t len, size_t limit);
uint32_t rewb_elf_open(const uint8_t* ptr, size_t len);
uint32_t rewb_elf_sections(uint32_t file);
void rewb_elf_close(uint32_t file);
*/
import "C"

import (
	"bytes"
	"compress/bzip2"
	"context"
	"debug/elf"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"time"
	"unsafe"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

const (
	bz2    = 3
	decode = 0
	encode = 1
	limit  = 256 << 20
)

// --- cgo: the crate linked in ---------------------------------------------------------------------------------
// The crate keeps its answer in a thread_local buffer (OUT) and its open files in a thread_local table (FILES).
// A goroutine can move to another OS thread between two cgo calls, so a call and the read of its answer must
// happen on one thread: runtime.LockOSThread here. A server would change the ABI instead (see the diary).

func cOut() []byte { return C.GoBytes(unsafe.Pointer(C.rewb_out_ptr()), C.int(C.rewb_out_len())) }

func cCodec(mode uint32, data []byte) []byte {
	rc := C.rewb_codec(bz2, C.uint32_t(mode), (*C.uint8_t)(unsafe.Pointer(&data[0])), C.size_t(len(data)), limit)
	if rc != 0 {
		panic(string(cOut()))
	}
	return cOut()
}

func cSections(data []byte) int {
	if C.rewb_elf_open((*C.uint8_t)(unsafe.Pointer(&data[0])), C.size_t(len(data))) != 0 {
		panic(string(cOut()))
	}
	var opened struct{ File uint32 }
	json.Unmarshal(cOut(), &opened)
	C.rewb_elf_sections(C.uint32_t(opened.File))
	var s []json.RawMessage
	json.Unmarshal(cOut(), &s)
	C.rewb_elf_close(C.uint32_t(opened.File))
	return len(s)
}

// --- wasm: the browser's module in wazero ---------------------------------------------------------------------

type wasm struct {
	ctx context.Context
	mod api.Module
	fn  map[string]api.Function
}

func (w *wasm) call(name string, args ...uint64) uint32 {
	r, err := w.fn[name].Call(w.ctx, args...)
	check(err)
	if len(r) == 0 {
		return 0
	}
	return uint32(r[0])
}

func (w *wasm) out() []byte {
	b, _ := w.mod.Memory().Read(w.call("rewb_out_ptr"), w.call("rewb_out_len"))
	return append([]byte(nil), b...)
}

func (w *wasm) in(data []byte) (uint32, func()) {
	p := w.call("rewb_alloc", uint64(len(data)))
	w.mod.Memory().Write(p, data)
	return p, func() { w.call("rewb_free", uint64(p), uint64(len(data))) }
}

func (w *wasm) codec(data []byte) []byte {
	p, free := w.in(data)
	defer free()
	if w.call("rewb_codec", bz2, decode, uint64(p), uint64(len(data)), limit) != 0 {
		panic(string(w.out()))
	}
	return w.out()
}

func (w *wasm) sections(data []byte) int {
	p, free := w.in(data)
	defer free()
	if w.call("rewb_elf_open", uint64(p), uint64(len(data))) != 0 {
		panic(string(w.out()))
	}
	var opened struct{ File uint64 }
	json.Unmarshal(w.out(), &opened)
	w.call("rewb_elf_sections", opened.File)
	var s []json.RawMessage
	json.Unmarshal(w.out(), &s)
	w.call("rewb_elf_close", opened.File)
	return len(s)
}

func newWasm(ctx context.Context, bin []byte, cfg wazero.RuntimeConfig) (*wasm, time.Duration) {
	t := time.Now()
	rt := wazero.NewRuntimeWithConfig(ctx, cfg)
	compiled, err := rt.CompileModule(ctx, bin)
	check(err)
	mod, err := rt.InstantiateModule(ctx, compiled, wazero.NewModuleConfig())
	check(err)
	w := &wasm{ctx: ctx, mod: mod, fn: map[string]api.Function{}}
	for _, n := range []string{"rewb_alloc", "rewb_free", "rewb_out_ptr", "rewb_out_len", "rewb_codec", "rewb_elf_open", "rewb_elf_sections", "rewb_elf_close"} {
		w.fn[n] = mod.ExportedFunction(n)
	}
	return w, time.Since(t)
}

// --- go: the standard library ---------------------------------------------------------------------------------

func goCodec(data []byte) []byte {
	out, err := io.ReadAll(bzip2.NewReader(bytes.NewReader(data)))
	check(err)
	return out
}

func goSections(data []byte) int {
	f, err := elf.NewFile(bytes.NewReader(data))
	check(err)
	n := 0
	for _, s := range f.Sections {
		if s.Name != "" && s.Flags&elf.SHF_ALLOC != 0 {
			n++
		}
	}
	return n
}

// --------------------------------------------------------------------------------------------------------------

// timeIt runs f n times (after one warm-up) and gives the fastest and the median run: on a busy machine the
// fastest is the least disturbed measurement of the code itself.
func timeIt(n, inner int, f func()) (best, median time.Duration) {
	f()
	ds := make([]time.Duration, n)
	for i := range ds {
		t := time.Now()
		for k := 0; k < inner; k++ {
			f()
		}
		ds[i] = time.Since(t) / time.Duration(inner)
	}
	sort.Slice(ds, func(a, b int) bool { return ds[a] < ds[b] })
	return ds[0], ds[n/2]
}

func main() {
	runtime.LockOSThread() // see cCodec
	repo := os.Args[1]
	ctx := context.Background()

	// input: the original's JavaScript libraries and the demo binaries, repeated to ~4 MB, bz2-encoded by the crate
	var plain []byte
	libs, _ := filepath.Glob(filepath.Join(repo, "imports/epson-driver-2026-12-05/tools/ninqlib/js/*.js"))
	demos, _ := filepath.Glob(filepath.Join(repo, "golden/bundle/state/demos/*/*"))
	for len(plain) < 4<<20 {
		for _, f := range append(libs, demos...) {
			b, _ := os.ReadFile(f)
			plain = append(plain, b...)
		}
	}
	packed := cCodec(encode, plain)
	protos, _ := filepath.Glob(filepath.Join(repo, "golden/bundle/state/demos/*/proto"))
	proto, _ := os.ReadFile(protos[0])
	wasmPath := filepath.Join(repo, "web/src/worker/wasm/rewb_wasm.wasm") // the browser's; or another build:
	if len(os.Args) > 2 {
		wasmPath = os.Args[2]
	}
	bin, _ := os.ReadFile(wasmPath)

	w, compile := newWasm(ctx, bin, wazero.NewRuntimeConfigCompiler())
	wi, compileI := newWasm(ctx, bin, wazero.NewRuntimeConfigInterpreter())
	fmt.Printf("input: %d bytes, bz2 %d bytes; ELF %d bytes\n", len(plain), len(packed), len(proto))
	fmt.Printf("wazero: compile + instantiate %v (compiler), %v (interpreter)\n\n", compile.Round(time.Millisecond), compileI.Round(time.Millisecond))

	// the three agree
	a, b, c := cCodec(decode, packed), w.codec(packed), goCodec(packed)
	fmt.Printf("bz2 decode equal: cgo=wasm %v, cgo=go %v, cgo=input %v\n", bytes.Equal(a, b), bytes.Equal(a, c), bytes.Equal(a, plain))
	fmt.Printf("sections (allocated): cgo %d, wasm %d, debug/elf %d\n\n", cSections(proto), w.sections(proto), goSections(proto))

	fmt.Printf("%-28s %24s %24s\n", "per call: fastest / median", "bz2 4 MB", "ELF sections")
	row := func(name string, codec func(), sections func(), runs int) {
		b1, m1 := timeIt(runs, 1, codec)
		b2, m2 := timeIt(25, 200, sections)
		fmt.Printf("%-28s %11v / %-10v %11v / %-10v\n", name, b1.Round(100*time.Microsecond), m1.Round(100*time.Microsecond), b2.Round(100*time.Nanosecond), m2.Round(100*time.Nanosecond))
	}
	row("cgo (native static lib)", func() { cCodec(decode, packed) }, func() { cSections(proto) }, 25)
	row("wasm in wazero (compiler)", func() { w.codec(packed) }, func() { w.sections(proto) }, 25)
	if os.Getenv("INTERP") != "" {
		row("wasm in wazero (interpreter)", func() { wi.codec(packed) }, func() { wi.sections(proto) }, 3)
	}
	row("go standard library", func() { goCodec(packed) }, func() { goSections(proto) }, 25)

	// the price of crossing into the module: one call that does nothing (rewb_out_len returns a number)
	cb, _ := timeIt(25, 100000, func() { C.rewb_out_len() })
	wb, _ := timeIt(25, 100000, func() { w.call("rewb_out_len") })
	fmt.Printf("\none empty call, fastest: cgo %v, wazero %v\n", cb, wb)
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}
