package gdb

import (
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"
	"time"
)

// The repository's recordings: demo:proto, its stdin, and what the original's debugger preset saw.
const (
	protoBin   = "../../../golden/bundle/state/demos/fe9684b7c5a7/proto"
	protoStdin = "../../../golden/bundle/state/ui/fixtures/proto-frames.bin"
	recording  = "../../../golden/ws/debugger.json"
	callSite   = 0x138c // frame_done's call to dispatch(cmd, payload, n): the recorded breakpoint ("at": "0x138c")
)

func needGdb(t *testing.T) {
	t.Helper()
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		t.Skip("demo:proto is an x86-64 Linux program")
	}
	if _, err := exec.LookPath("gdb"); err != nil {
		t.Skip("no gdb")
	}
}

// copyExec puts a copy of the program in a folder of the test's own, as the runner keeps files it runs.
func copyExec(t *testing.T, from string) string {
	t.Helper()
	in, err := os.Open(from)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	to := filepath.Join(t.TempDir(), filepath.Base(from))
	out, err := os.OpenFile(to, os.O_CREATE|os.O_WRONLY, 0o700)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(out, in); err != nil {
		t.Fatal(err)
	}
	out.Close()
	return to
}

func hexNum(t *testing.T, s string) uint64 {
	t.Helper()
	v, err := strconv.ParseUint(s[2:], 16, 64)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// The same stops as the original's e-debugger run: break at the call to dispatch, read cmd (rdi), n (rdx) and the
// payload at rsi, five times, then the program exits with 0.
func TestProtoUnderGdbMatchesTheRecording(t *testing.T) {
	needGdb(t)
	var rec struct {
		Full struct {
			Tiles map[string]struct {
				Value []map[string]any `json:"value"`
			} `json:"tiles"`
		} `json:"full"`
	}
	raw, err := os.ReadFile(recording)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &rec); err != nil {
		t.Fatal(err)
	}
	want := rec.Full.Tiles["stops"].Value

	s, err := Start(Options{Path: copyExec(t, protoBin), Stdin: protoStdin, Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if !s.HasBase {
		t.Fatal("no mapping of the program found")
	}
	if err := s.Break(s.Base + callSite); err != nil { // a PIE: static base 0, so the slide is the base
		t.Fatal(err)
	}
	var got []map[string]any
	for range 20 {
		st, err := s.Continue(10 * time.Second)
		if err != nil {
			t.Fatal(err)
		}
		if st.Reason != "breakpoint" {
			got = append(got, map[string]any{"stop": st.Reason, "code": float64(*st.Code)})
			break
		}
		cmd, _ := s.Register("rdi")
		n, _ := s.Register("rdx")
		payload := ""
		if hexNum(t, n) > 0 {
			p, _ := s.Register("rsi")
			if payload, err = s.Read(hexNum(t, p), int(hexNum(t, n))); err != nil {
				t.Fatal(err)
			}
		}
		at := "0x" + strconv.FormatUint(hexNum(t, *st.Addr)-s.Base, 16)
		got = append(got, map[string]any{"stop": "dispatch", "at": at, "cmd": cmd, "n": float64(hexNum(t, n)), "payload": payload})
	}
	a, _ := json.Marshal(got)
	b, _ := json.Marshal(want)
	if string(a) != string(b) {
		t.Fatalf("stops differ from the recording\n got: %s\nwant: %s", a, b)
	}
}

func TestContinueStopsAtItsDeadline(t *testing.T) {
	needGdb(t)
	sleep, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("no sleep")
	}
	s, err := Start(Options{Path: copyExec(t, sleep), Args: []string{"30"}, Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	t0 := time.Now()
	st, err := s.Continue(500 * time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if st.Reason != "timeout" || time.Since(t0) > 10*time.Second {
		t.Fatalf("stop %+v after %s", st, time.Since(t0))
	}
	if _, err := s.Frames(); err != nil { // gdb still answers
		t.Fatal(err)
	}
}

func TestAnErrorCarriesGdbsMessage(t *testing.T) {
	needGdb(t)
	s, err := Start(Options{Path: copyExec(t, protoBin), Stdin: protoStdin, Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.Register("nosuchreg"); err == nil {
		t.Fatal("expected an error")
	} else {
		t.Log(err)
	}
}
