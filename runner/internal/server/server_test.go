package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

const token = "test-token"

type runner struct {
	*httptest.Server
	port int
	srv  *Server
}

func start(t *testing.T, cfg Config) *runner {
	t.Helper()
	ts := httptest.NewUnstartedServer(nil)
	port := ts.Listener.Addr().(*net.TCPAddr).Port
	cfg.Port, cfg.Token = port, token
	if cfg.State == "" {
		cfg.State = t.TempDir()
	}
	srv, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	ts.Config.Handler = srv.Handler()
	ts.Start()
	t.Cleanup(func() { ts.Close(); srv.Close() })
	return &runner{ts, port, srv}
}

type reply struct {
	status int
	header http.Header
	OK     bool            `json:"ok"`
	Value  json.RawMessage `json:"value"`
	Error  string          `json:"error"`
	Hint   string          `json:"hint"`
}

func (r *runner) do(t *testing.T, method, path string, body io.Reader, hdr map[string]string) reply {
	t.Helper()
	req, err := http.NewRequest(method, r.URL+path, body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	for k, v := range hdr {
		if k == "Host" {
			req.Host = v
		} else if v == "" {
			req.Header.Del(k)
		} else {
			req.Header.Set(k, v)
		}
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out := reply{status: res.StatusCode, header: res.Header}
	raw, _ := io.ReadAll(res.Body)
	_ = json.Unmarshal(raw, &out)
	return out
}

func (r *runner) post(t *testing.T, path string, v any) reply {
	b, _ := json.Marshal(v)
	return r.do(t, "POST", path, bytes.NewReader(b), map[string]string{"Content-Type": "application/json"})
}

func TestTheChecks(t *testing.T) {
	r := start(t, Config{Origins: []string{"http://localhost:5173"}})
	if got := r.do(t, "GET", "/runner/hello", nil, nil); got.status != 200 || !got.OK {
		t.Fatalf("hello: %+v", got)
	}
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Authorization": ""}); got.status != 401 {
		t.Fatalf("no token: %d", got.status)
	}
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Authorization": "Bearer wrong"}); got.status != 401 {
		t.Fatalf("wrong token: %d", got.status)
	}
	// DNS rebinding: the request reached 127.0.0.1, but the page's name is someone else's
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Host": "attacker.example:" + strconv.Itoa(r.port)}); got.status != 421 {
		t.Fatalf("foreign Host: %d", got.status)
	}
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Origin": "https://attacker.example"}); got.status != 403 || !strings.Contains(got.Hint, "--origin") {
		t.Fatalf("foreign Origin: %+v", got)
	}
	own := fmt.Sprintf("http://127.0.0.1:%d", r.port)
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Origin": own}); got.status != 200 || got.header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("own Origin: %d %q", got.status, got.header.Get("Access-Control-Allow-Origin"))
	}
	if got := r.do(t, "GET", "/runner/hello", nil, map[string]string{"Origin": "http://localhost:5173"}); got.status != 200 || got.header.Get("Access-Control-Allow-Origin") != "http://localhost:5173" {
		t.Fatalf("allowed Origin: %d %q", got.status, got.header.Get("Access-Control-Allow-Origin"))
	}
	pre := r.do(t, "OPTIONS", "/runner/debug/start", nil, map[string]string{"Origin": "http://localhost:5173", "Authorization": "", "Access-Control-Request-Method": "POST"})
	if pre.status != 204 || !strings.Contains(pre.header.Get("Access-Control-Allow-Headers"), "authorization") {
		t.Fatalf("preflight: %d %v", pre.status, pre.header)
	}
	if got := r.do(t, "OPTIONS", "/runner/debug/start", nil, map[string]string{"Origin": "https://attacker.example", "Authorization": ""}); got.status != 403 {
		t.Fatalf("foreign preflight: %d", got.status)
	}
	if got := r.post(t, "/runner/debug/start", map[string]any{"file": map[string]any{"path": "/bin/true"}}); got.status != 403 || got.Hint != "Start the runner with --allow debug" {
		t.Fatalf("no ability: %+v", got)
	}
	if got := r.do(t, "GET", "/runner/nothing", nil, nil); got.status != 404 || got.OK {
		t.Fatalf("unknown route: %+v", got)
	}
}

func sha(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func TestFilesAreNamedByTheirHash(t *testing.T) {
	r := start(t, Config{})
	body := []byte("hello runner")
	if got := r.do(t, "PUT", "/runner/files/"+sha([]byte("other")), bytes.NewReader(body), nil); got.status != 400 || !strings.Contains(got.Error, "hash to") {
		t.Fatalf("wrong hash: %+v", got)
	}
	if got := r.do(t, "HEAD", "/runner/files/"+sha(body), nil, nil); got.status != 404 {
		t.Fatalf("not held yet: %d", got.status)
	}
	if got := r.do(t, "PUT", "/runner/files/"+sha(body), bytes.NewReader(body), nil); got.status != 200 || !got.OK {
		t.Fatalf("put: %+v", got)
	}
	if got := r.do(t, "HEAD", "/runner/files/"+sha(body), nil, nil); got.status != 200 {
		t.Fatalf("held: %d", got.status)
	}
	other := []byte("sent without a name")
	if got := r.do(t, "POST", "/runner/files", bytes.NewReader(other), nil); !got.OK || !strings.Contains(string(got.Value), sha(other)) {
		t.Fatalf("post: %+v %s", got, got.Value)
	}
	if got := r.do(t, "HEAD", "/runner/files/"+sha(other), nil, nil); got.status != 200 {
		t.Fatalf("held after post: %d", got.status)
	}
	if got := r.do(t, "HEAD", "/runner/files/not-a-hash", nil, nil); got.status != 400 {
		t.Fatalf("bad name: %d", got.status)
	}
}

func TestPathsOutsideReadAreRefused(t *testing.T) {
	inside := t.TempDir()
	os.WriteFile(filepath.Join(inside, "prog"), []byte("x"), 0o700)
	r := start(t, Config{Allow: map[string]bool{"debug": true}, Read: []string{inside}, Gdb: "no-such-gdb"})
	if got := r.post(t, "/runner/debug/start", map[string]any{"file": map[string]any{"path": "/etc/passwd"}}); got.status != 403 || !strings.Contains(got.Hint, "--read") {
		t.Fatalf("outside: %+v", got)
	}
	// inside: the path is accepted, and the request gets as far as starting gdb
	if got := r.post(t, "/runner/debug/start", map[string]any{"file": map[string]any{"path": filepath.Join(inside, "prog")}}); got.status != 502 || !strings.Contains(got.Error, "gdb") {
		t.Fatalf("inside: %+v", got)
	}
}

func TestServesTheApp(t *testing.T) {
	dist := t.TempDir()
	os.WriteFile(filepath.Join(dist, "index.html"), []byte("<!doctype html><title>bench</title>"), 0o600)
	r := start(t, Config{Dist: dist, Isolation: true})
	res, err := http.Get(r.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(string(b), "bench") || res.Header.Get("Cross-Origin-Embedder-Policy") != "require-corp" {
		t.Fatalf("app: %d %q %v", res.StatusCode, b, res.Header)
	}
}

// The protocol end to end: send demo:proto and its stdin by hash, start it under gdb, break at the recorded call
// site, and read the first stop's cmd (0x1, as the original's e-debugger run).
func TestDebugOverHTTP(t *testing.T) {
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		t.Skip("demo:proto is an x86-64 Linux program")
	}
	if _, err := exec.LookPath("gdb"); err != nil {
		t.Skip("no gdb")
	}
	r := start(t, Config{Allow: map[string]bool{"debug": true}, Gdb: "gdb"})
	send := func(path string) string {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := r.do(t, "PUT", "/runner/files/"+sha(b), bytes.NewReader(b), nil); !got.OK {
			t.Fatalf("put %s: %+v", path, got)
		}
		return sha(b)
	}
	prog := send("../../../golden/bundle/state/demos/fe9684b7c5a7/proto")
	stdin := send("../../../golden/bundle/state/ui/fixtures/proto-frames.bin")
	got := r.post(t, "/runner/debug/start", map[string]any{"file": map[string]any{"sha256": prog}, "stdin": map[string]any{"sha256": stdin}})
	if !got.OK {
		t.Fatalf("start: %+v", got)
	}
	var s struct {
		ID   int    `json:"id"`
		Base string `json:"base"`
	}
	json.Unmarshal(got.Value, &s)
	base, _ := strconv.ParseUint(strings.TrimPrefix(s.Base, "0x"), 16, 64)
	at := fmt.Sprintf("/runner/debug/%d", s.ID)
	if got := r.post(t, at, map[string]any{"what": "break", "address": fmt.Sprintf("%#x", base+0x138c)}); !got.OK {
		t.Fatalf("break: %+v", got)
	}
	stop := r.post(t, at, map[string]any{"what": "continue"})
	if !stop.OK || !strings.Contains(string(stop.Value), `"reason":"breakpoint"`) {
		t.Fatalf("continue: %+v %s", stop, stop.Value)
	}
	if got := r.post(t, at, map[string]any{"what": "register", "name": "rdi"}); string(got.Value) != `"0x1"` {
		t.Fatalf("rdi: %s", got.Value)
	}
	if got := r.post(t, at, map[string]any{"what": "frames"}); !strings.Contains(string(got.Value), "frame_done") {
		t.Fatalf("frames: %s", got.Value)
	}
	if got := r.post(t, at, map[string]any{"what": "stop"}); !got.OK {
		t.Fatalf("stop: %+v", got)
	}
	if got := r.post(t, at, map[string]any{"what": "frames"}); got.status != 404 {
		t.Fatalf("after stop: %+v", got)
	}
}
