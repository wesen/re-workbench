// Probe (REWB-001, Step 20): can a Go program use the browser's Rust module (web/src/worker/wasm/rewb_wasm.wasm)
// unchanged, through wazero (a WebAssembly runtime in pure Go)? It opens demo:proto, lists its sections, and
// compares them with Go's own debug/elf.
//
// Usage: go run ./wazero <re-workbench checkout>
package main

import (
	"context"
	"debug/elf"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/tetratelabs/wazero"
)

func main() {
	repo := os.Args[1]
	ctx := context.Background()
	wasm, err := os.ReadFile(filepath.Join(repo, "web/src/worker/wasm/rewb_wasm.wasm"))
	check(err)
	t0 := time.Now()
	rt := wazero.NewRuntime(ctx)
	defer rt.Close(ctx)
	mod, err := rt.Instantiate(ctx, wasm)
	check(err)
	fmt.Printf("instantiated %d bytes in %v\n", len(wasm), time.Since(t0))

	call := func(name string, args ...uint64) uint32 {
		r, err := mod.ExportedFunction(name).Call(ctx, args...)
		check(err)
		if len(r) == 0 {
			return 0
		}
		return uint32(r[0])
	}
	out := func() []byte {
		p, n := call("rewb_out_ptr"), call("rewb_out_len")
		b, ok := mod.Memory().Read(p, n)
		if !ok {
			panic("out buffer outside memory")
		}
		return append([]byte(nil), b...)
	}
	call("rewb_version")
	fmt.Printf("rewb_version: %s\n", out())

	matches, _ := filepath.Glob(filepath.Join(repo, "golden/bundle/state/demos/*/proto"))
	data, err := os.ReadFile(matches[0])
	check(err)
	ptr := call("rewb_alloc", uint64(len(data)))
	mod.Memory().Write(ptr, data)
	t1 := time.Now()
	rc := call("rewb_elf_open", uint64(ptr), uint64(len(data)))
	call("rewb_free", uint64(ptr), uint64(len(data)))
	fmt.Printf("rewb_elf_open rc %d: %s (%v)\n", rc, out(), time.Since(t1))
	var opened struct{ File uint64 }
	check(json.Unmarshal(out(), &opened))
	rc = call("rewb_elf_sections", opened.File)
	var rust []struct {
		Name    string `json:"name"`
		Address string `json:"address"`
		Size    uint64 `json:"size"`
	}
	check(json.Unmarshal(out(), &rust))
	fmt.Printf("rewb_elf_sections rc %d: %d sections\n", rc, len(rust))

	f, err := elf.NewFile(bytesReader(data))
	check(err)
	var std []string
	for _, s := range f.Sections {
		if s.Name != "" {
			std = append(std, fmt.Sprintf("%s 0x%x %d", s.Name, s.Addr, s.Size))
		}
	}
	var fromRust []string
	for _, s := range rust {
		fromRust = append(fromRust, fmt.Sprintf("%s %s %d", s.Name, s.Address, s.Size))
	}
	same := 0
	set := map[string]bool{}
	for _, s := range std {
		set[s] = true
	}
	for _, s := range fromRust {
		if set[s] {
			same++
		} else {
			fmt.Println("  only in the Rust module:", s)
		}
	}
	fmt.Printf("sections: Rust module %d, debug/elf %d (named), equal %d\n", len(fromRust), len(std), same)
	fmt.Println("first three from the Rust module:", fromRust[:3])
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}

type reader struct{ b []byte }

func (r reader) ReadAt(p []byte, off int64) (int, error) {
	if off >= int64(len(r.b)) {
		return 0, fmt.Errorf("EOF")
	}
	return copy(p, r.b[off:]), nil
}

func bytesReader(b []byte) reader { return reader{b} }
