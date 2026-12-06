// Probe (REWB-001, Step 20): do the ninq bench's script libraries run unchanged in goja, the version
// go-go-goja pins (github.com/dop251/goja v0.0.0-20261103151521-97b96e1e55f5)?
//
// For every recorded preset (golden/ws/*.json) it does what the worker's BenchHost does (host.ts: context,
// execute), with goja in place of QuickJS:
//  1. a fresh runtime: __host (the door), the prelude, then acorn, rewrite, ninq, fmt, fmt_formats, fmt_tools, ui;
//  2. __ninq_rewrite(script), then the script in the original's async wrapper (100,000 newlines first);
//  3. every tile: a builder is built with __ninq_build(id) (that is where ninq/fmt decodes), a ready tile is read
//     from the bench; its value is compared with the recording's (paths: <state> -> /ninq-state).
//
// The door answers what the script libraries ask for that needs no engine: ui_* registrations, the state, params,
// fixtures, fmt_read/fmt_glob from golden/bundle, zlib/deflate/gzip/bz2 decoding, require. Everything else (the
// engine: report, run, ...) is refused by name, so a preset that needs it says so; that is not a goja result.
//
// Usage: go run . <re-workbench checkout> <out dir>
package main

import (
	"bytes"
	"compress/bzip2"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"time"

	"github.com/dop251/goja"
)

const (
	offset = 100000
	state  = "/ninq-state"
)

var repo, tools, bundle string

func read(p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		panic(err)
	}
	return string(b)
}

type lib struct {
	name, src string
	prog      *goja.Program // compiled once, run in every runtime
}

func j(p string) lib {
	l := lib{name: filepath.Base(p), src: read(filepath.Join(tools, p))}
	l.prog = goja.MustCompile(l.name, l.src, false)
	return l
}

type golden struct {
	Full struct {
		Title  string                     `json:"title"`
		Ms     float64                    `json:"ms"`
		Script string                     `json:"script"`
		State  map[string]any             `json:"state"`
		Ids    []string                   `json:"ids"`
		Tiles  map[string]json.RawMessage `json:"tiles"`
	} `json:"full"`
}

// --- the door -----------------------------------------------------------------------------------------------

type door struct {
	bench   map[string]any
	state   map[string]any
	calls   map[string]int
	refused map[string]int
}

func reply(v any, err error) string {
	var b []byte
	if err != nil {
		b, _ = json.Marshal(map[string]any{"ok": false, "error": err.Error()})
	} else {
		b, _ = json.Marshal(map[string]any{"ok": true, "value": v})
	}
	return string(b)
}

func (d *door) call(text string) string {
	var r map[string]any
	if err := json.Unmarshal([]byte(text), &r); err != nil {
		return reply(nil, err)
	}
	do, _ := r["do"].(string)
	d.calls[do]++
	v, err := d.answer(do, r)
	return reply(v, err)
}

func str(r map[string]any, k string) string { s, _ := r[k].(string); return s }

func local(p string) (string, error) {
	if p == state || strings.HasPrefix(p, state+"/") {
		return filepath.Join(bundle, strings.TrimPrefix(p, state)), nil
	}
	return "", fmt.Errorf("probe: %s is not in the bundle", p)
}

func resolve(p string) (string, error) {
	if strings.HasPrefix(p, "demo:") {
		m, _ := filepath.Glob(filepath.Join(bundle, "demos", "*", p[5:]))
		if len(m) == 0 {
			return "", fmt.Errorf("No demo file is called '%s'", p[5:])
		}
		return state + strings.TrimPrefix(m[0], bundle), nil
	}
	return p, nil
}

func (d *door) answer(do string, r map[string]any) (any, error) {
	switch do {
	case "ui_bench":
		d.bench, _ = r["bench"].(map[string]any)
		return true, nil
	case "ui_slice", "ui_keys", "ui_select", "ui_producer", "ui_effect", "ui_doc":
		return true, nil
	case "ui_state":
		s := map[string]any{}
		for k, v := range d.state {
			s[k] = v
		}
		return s, nil
	case "ui_selected":
		if r["id"] == nil {
			return map[string]any{}, nil
		}
		return nil, nil
	case "log":
		return nil, nil
	case "param", "fmt_param":
		name := str(r, "name")
		opts, _ := r["options"].(map[string]any)
		if ps, ok := d.state["params"].(map[string]any); ok {
			if v, ok := ps[name]; ok {
				return v, nil
			}
		}
		if v, ok := opts["value"]; ok && v != nil {
			return v, nil
		}
		if cs, ok := opts["choices"].([]any); ok && len(cs) > 0 {
			return cs[0], nil
		}
		return nil, fmt.Errorf("The parameter '%s' needs a value.", name)
	case "ui_fixture":
		name := str(r, "name")
		p := state + "/ui/fixtures/" + name
		if strings.ContainsAny(name, "*?[") {
			return p, nil
		}
		l, _ := local(p)
		if _, err := os.Stat(l); err != nil {
			return nil, fmt.Errorf("No fixture '%s'", name)
		}
		return p, nil
	case "fmt_read":
		p, err := resolve(str(r, "path"))
		if err != nil {
			return nil, err
		}
		l, err := local(p)
		if err != nil {
			return nil, err
		}
		data, err := os.ReadFile(l)
		if err != nil {
			return nil, fmt.Errorf("%s is not a file", str(r, "path"))
		}
		start := 0
		if f, ok := r["from"].(float64); ok {
			start = int(f)
		}
		end := len(data)
		if n, ok := r["size"].(float64); ok && start+int(n) < end {
			end = start + int(n)
		}
		if start > end {
			start = end
		}
		return map[string]any{"b64": base64.StdEncoding.EncodeToString(data[start:end]), "name": path.Base(p), "size": len(data), "path": p, "mtime": 0}, nil
	case "fmt_glob":
		p, err := resolve(str(r, "pattern"))
		if err != nil {
			return nil, err
		}
		l, err := local(p)
		if err != nil {
			return nil, err
		}
		m, _ := filepath.Glob(l)
		out := []string{}
		for _, f := range m {
			if st, err := os.Stat(f); err == nil && !st.IsDir() {
				out = append(out, state+strings.TrimPrefix(f, bundle))
			}
		}
		sort.Strings(out)
		return out, nil
	case "fmt_codec":
		return codec(r)
	case "require":
		root := state + "/workspaces"
		base := root
		if from := str(r, "from"); from != "" {
			base = path.Dir(from)
		}
		p := path.Join(base, str(r, "path"))
		if !strings.HasSuffix(p, ".js") {
			p += ".js"
		}
		rel := strings.TrimPrefix(p, root+"/lib/")
		b, err := os.ReadFile(filepath.Join(tools, "ninqlib/examples/lib", rel))
		if err != nil {
			return nil, fmt.Errorf("require('%s') was not found", str(r, "path"))
		}
		return map[string]any{"path": p, "text": string(b)}, nil
	}
	d.refused[do]++
	return nil, fmt.Errorf("probe door: no '%s' (not part of this probe)", do)
}

func codec(r map[string]any) (any, error) {
	name, mode := str(r, "codec"), str(r, "mode")
	data, err := base64.StdEncoding.DecodeString(str(r, "b64"))
	if err != nil {
		return nil, err
	}
	if mode != "decode" {
		return nil, fmt.Errorf("probe door: no %s encoding", name)
	}
	br := bytes.NewReader(data) // an io.ByteReader: flate reads exactly what the stream uses
	var rd io.Reader
	switch name {
	case "zlib":
		z, err := zlib.NewReader(br)
		if err != nil {
			return nil, err
		}
		rd = z
	case "deflate":
		rd = flate.NewReader(br)
	case "gzip":
		z, err := gzip.NewReader(br)
		if err != nil {
			return nil, err
		}
		z.Multistream(false)
		rd = z
	case "bz2":
		rd = bzip2.NewReader(br)
	default:
		return nil, fmt.Errorf("probe door: no codec '%s'", name)
	}
	out, err := io.ReadAll(rd)
	if err != nil {
		return nil, fmt.Errorf("%s: %v", name, err)
	}
	v := map[string]any{"b64": base64.StdEncoding.EncodeToString(out)}
	if s, _ := r["stream"].(bool); s {
		v["used"] = len(data) - br.Len()
	}
	return v, nil
}

// --- one preset ---------------------------------------------------------------------------------------------

type tileResult struct {
	ID     string `json:"id"`
	How    string `json:"how"`    // built | ready | plan (needs the engine) | error
	Equal  *bool  `json:"equal"`  // value equal to the recording's
	Detail string `json:"detail,omitempty"`
}

type result struct {
	Name      string         `json:"name"`
	Done      string         `json:"done"`
	Error     string         `json:"error,omitempty"`
	TitleOK   bool           `json:"titleOK"`
	IdsOK     bool           `json:"idsOK"`
	Tiles     []tileResult   `json:"tiles"`
	Refused   map[string]int `json:"refused,omitempty"`
	ContextMs float64        `json:"contextMs"`
	ScriptMs  float64        `json:"scriptMs"`
	BuildMs   float64        `json:"buildMs"`
	OrigMs    float64        `json:"origMs"` // the recording's ms (the original: Python + QuickJS, engine included)
}

func ms(t time.Time) float64 { return float64(time.Since(t).Microseconds()) / 1000 }

func plain(v any) any { // JSON round trip, so that Go values compare as JSON values
	b, _ := json.Marshal(v)
	var out any
	json.Unmarshal(b, &out)
	return out
}

func recorded(raw json.RawMessage) map[string]any {
	var t map[string]any
	json.Unmarshal([]byte(strings.ReplaceAll(string(raw), "<state>", state)), &t)
	return t
}

func runPreset(name string, g golden, prelude lib, libs []lib) (res result, rewritten string) {
	res.Name = name
	res.OrigMs = g.Full.Ms
	d := &door{state: g.Full.State, calls: map[string]int{}, refused: map[string]int{}}
	t0 := time.Now()
	vm := goja.New()
	vm.Set("__host", d.call)
	mustRun(vm, "init", "globalThis.__keep_internals = true")
	mustRunProgram(vm, prelude)
	mustRun(vm, "init", "delete globalThis.__live")
	for _, l := range libs {
		mustRunProgram(vm, l)
	}
	res.ContextMs = ms(t0)

	t1 := time.Now()
	rewrite, _ := goja.AssertFunction(vm.Get("__ninq_rewrite"))
	code, err := rewrite(goja.Undefined(), vm.ToValue(g.Full.Script))
	if err != nil {
		res.Done, res.Error = "rewrite-error", err.Error()
		return
	}
	rewritten = code.String()
	wrapper := strings.Repeat("\n", offset) + "(async () => {" + rewritten + "\n})().then(() => { globalThis.__done = \"ok\" }, e => { globalThis.__done = \"error\"; globalThis.__error = String(e && e.message || e); globalThis.__stack = String(e && e.stack || \"\") })"
	if _, err := vm.RunScript("script.js", wrapper); err != nil {
		res.Done, res.Error = "exception", err.Error()
		return
	}
	res.ScriptMs = ms(t1)
	res.Done = fmt.Sprint(vm.Get("__done"))
	if res.Done != "ok" {
		res.Error = fmt.Sprint(vm.Get("__error"))
	}
	res.Refused = d.refused
	if d.bench == nil {
		return
	}
	res.TitleOK = d.bench["title"] == g.Full.Title
	tiles, _ := d.bench["tiles"].(map[string]any)
	ids := make([]string, 0, len(tiles))
	for id := range tiles {
		ids = append(ids, id)
	}
	want := append([]string(nil), g.Full.Ids...)
	sort.Strings(ids)
	sort.Strings(want)
	res.IdsOK = reflect.DeepEqual(ids, want)

	t2 := time.Now()
	build, _ := goja.AssertFunction(vm.Get("__ninq_build"))
	for _, id := range g.Full.Ids {
		spec, _ := tiles[id].(map[string]any)
		tr := tileResult{ID: id}
		var tile map[string]any
		if spec != nil && spec["kind"] == "builder" {
			out, err := build(goja.Undefined(), vm.ToValue(id))
			if err != nil {
				tr.How, tr.Detail = "error", err.Error()
				res.Tiles = append(res.Tiles, tr)
				continue
			}
			var b map[string]any
			json.Unmarshal([]byte(out.String()), &b)
			if e, ok := b["error"].(string); ok {
				tr.How, tr.Detail = "error", e
				res.Tiles = append(res.Tiles, tr)
				continue
			}
			tile, _ = b["tile"].(map[string]any)
			tr.How = "built"
		} else {
			tile = spec
			tr.How = "ready"
		}
		if tile == nil {
			tr.How = "error"
			tr.Detail = "no tile"
		} else if _, hasPlan := tile["plan"]; hasPlan {
			tr.How = "plan"
		} else if _, hasValue := tile["value"]; hasValue {
			rec := recorded(g.Full.Tiles[id])
			eq := reflect.DeepEqual(plain(tile["value"]), plain(rec["value"]))
			tr.Equal = &eq
			if !eq {
				a, _ := json.Marshal(tile["value"])
				b, _ := json.Marshal(rec["value"])
				tr.Detail = fmt.Sprintf("goja %.160s | recorded %.160s", a, b)
			}
		} else {
			tr.Detail = fmt.Sprintf("kind %v, no value (bound, controls, …)", tile["kind"])
		}
		res.Tiles = append(res.Tiles, tr)
	}
	res.BuildMs = ms(t2)
	return
}

func mustRunProgram(vm *goja.Runtime, l lib) {
	if _, err := vm.RunProgram(l.prog); err != nil {
		panic(fmt.Sprintf("%s: %v", l.name, err))
	}
}

func mustRun(vm *goja.Runtime, name, src string) {
	if _, err := vm.RunScript(name, src); err != nil {
		panic(fmt.Sprintf("%s: %v", name, err))
	}
}

func main() {
	repo = os.Args[1]
	out := os.Args[2]
	tools = filepath.Join(repo, "imports/epson-driver-2026-12-05/tools")
	bundle = filepath.Join(repo, "golden/bundle/state")
	os.MkdirAll(out, 0o755)

	prelude := j("binqlib/js/prelude.js")
	acorn, rw := j("ninqlib/js/vendor/acorn.js"), j("ninqlib/js/rewrite.js")
	libs := []lib{acorn, rw, j("ninqlib/js/ninq.js"), j("ninqlib/js/fmt.js"), j("ninqlib/js/fmt_formats.js"), j("ninqlib/js/fmt_tools.js"), j("ninqlib/js/ui.js")}

	// 1. every library compiles (store.js and shapes.js too: the tools context)
	for _, l := range append(append([]lib{prelude}, libs...), j("ninqlib/js/store.js"), j("ninqlib/js/shapes.js")) {
		t := time.Now()
		_, err := goja.Compile(l.name, l.src, false)
		fmt.Printf("compile %-16s %6.1f ms  %v\n", l.name, ms(t), errText(err))
	}

	// 2. every preset
	files, _ := filepath.Glob(filepath.Join(repo, "golden/ws/*.json"))
	sort.Strings(files)
	rewrites := map[string]string{}
	var results []result
	for _, f := range files {
		name := strings.TrimSuffix(filepath.Base(f), ".json")
		var g golden
		json.Unmarshal([]byte(read(f)), &g)
		var res result
		var code string
		func() {
			defer func() {
				if p := recover(); p != nil {
					res = result{Name: name, Done: "panic", Error: fmt.Sprint(p)}
				}
			}()
			res, code = runPreset(name, g, prelude, libs)
		}()
		rewrites[name] = code
		results = append(results, res)
	}
	b, _ := json.MarshalIndent(results, "", " ")
	os.WriteFile(filepath.Join(out, "goja-results.json"), b, 0o644)
	b, _ = json.Marshal(rewrites)
	os.WriteFile(filepath.Join(out, "goja-rewrites.json"), b, 0o644)

	// summary
	var ok, bench, equal, differ, plans, errs, built int
	var ctx, scr, bld float64
	for _, r := range results {
		if r.Done == "ok" {
			ok++
		}
		if r.TitleOK && r.IdsOK {
			bench++
		}
		ctx += r.ContextMs
		scr += r.ScriptMs
		bld += r.BuildMs
		for _, t := range r.Tiles {
			switch {
			case t.How == "plan":
				plans++
			case t.How == "error":
				errs++
			case t.Equal != nil && *t.Equal:
				equal++
			case t.Equal != nil:
				differ++
			}
			if t.How == "built" {
				built++
			}
		}
		line := fmt.Sprintf("%-14s %-6s bench %-5v ctx %6.1f ms  script %6.1f ms  build %7.1f ms  original %7.1f ms", r.Name, r.Done, r.TitleOK && r.IdsOK, r.ContextMs, r.ScriptMs, r.BuildMs, r.OrigMs)
		if r.Error != "" {
			line += "  | " + strings.SplitN(r.Error, "\n", 2)[0]
		}
		fmt.Println(line)
	}
	n := float64(len(results))
	fmt.Printf("\n%d presets: %d scripts finished ok; %d benches with the recorded title and tile ids\n", len(results), ok, bench)
	fmt.Printf("tiles: %d with a value equal to the recording, %d different, %d plans (need the engine), %d errors; %d built by builders\n", equal, differ, plans, errs, built)
	fmt.Printf("mean per preset: context %.1f ms, script %.1f ms, builds %.1f ms\n", ctx/n, scr/n, bld/n)
}

func errText(err error) string {
	if err == nil {
		return "ok"
	}
	return err.Error()
}
