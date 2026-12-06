package gdb

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Options says how the program is started under gdb.
type Options struct {
	Gdb   string            // the gdb to run ("gdb" when empty)
	Path  string            // the program
	Args  []string          // its arguments
	Stdin string            // a file for its standard input ("" means /dev/null, never the runner's pipe to gdb)
	Env   map[string]string // set in its environment
	Dir   string            // a folder of the session's own (its standard output goes to Dir/stdout)
}

// Session is one program under gdb. Its methods are safe to call from several goroutines; they run one at a time.
type Session struct {
	mu       sync.Mutex
	cmd      *exec.Cmd
	in       *os.File
	lines    chan string
	Path     string
	Base     uint64
	HasBase  bool
	lastUsed time.Time
	closed   bool
}

// CommandSeconds bounds every command but continue, which has its own deadline.
const CommandSeconds = 20

// ErrGone is returned once gdb has exited.
var ErrGone = errors.New("gdb stopped answering")

// quote is debug.py's _quote: an argument for gdb's starti line.
func quote(s string) string {
	if s != "" && !strings.ContainsAny(s, " \t\n'\"\\<>|&;$`*?") {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// Start runs gdb on the program and stops it at its first instruction (starti), as debug.py's GdbSession does, with
// address randomisation off. It reads where the program was mapped (Base) for the worker's slide.
func Start(o Options) (*Session, error) {
	gdbPath := o.Gdb
	if gdbPath == "" {
		gdbPath = "gdb"
	}
	if _, err := exec.LookPath(gdbPath); err != nil {
		return nil, fmt.Errorf("debug() needs gdb on Linux: %w", err)
	}
	stdinR, stdinW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	outR, outW, err := os.Pipe()
	if err != nil {
		stdinR.Close()
		stdinW.Close()
		return nil, err
	}
	cmd := exec.Command(gdbPath, "--interpreter=mi2", "-q", "-nx", o.Path)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = stdinR, outW, outW // gdb's messages and MI on one stream, as Popen(stderr=STDOUT)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}  // a signal for the page's runner does not reach gdb
	if err := cmd.Start(); err != nil {
		stdinR.Close()
		stdinW.Close()
		outR.Close()
		outW.Close()
		return nil, err
	}
	stdinR.Close()
	outW.Close()
	s := &Session{cmd: cmd, in: stdinW, lines: make(chan string, 256), Path: o.Path, lastUsed: time.Now()}
	go func() {
		sc := bufio.NewScanner(outR)
		sc.Buffer(make([]byte, 64<<10), 16<<20)
		for sc.Scan() {
			s.lines <- sc.Text()
		}
		close(s.lines)
		outR.Close()
	}()
	fail := func(err error) (*Session, error) { s.Close(); return nil, err }
	if _, _, err := s.read(false, CommandSeconds*time.Second); err != nil {
		return fail(err)
	}
	if _, _, err := s.mi("-gdb-set disable-randomization on", false, CommandSeconds*time.Second); err != nil {
		return fail(err)
	}
	for k, v := range o.Env {
		if _, err := s.console(fmt.Sprintf("set environment %s=%s", k, v), false, CommandSeconds*time.Second); err != nil {
			return fail(err)
		}
	}
	stdin := o.Stdin
	if stdin == "" {
		stdin = os.DevNull
	}
	parts := []string{"starti"}
	for _, a := range o.Args {
		parts = append(parts, quote(a))
	}
	line := strings.Join(parts, " ") + " < " + quote(stdin)
	if o.Dir != "" {
		line += " > " + quote(filepath.Join(o.Dir, "stdout")) // the program's output does not mix with MI
	}
	if _, err := s.console(line, true, CommandSeconds*time.Second); err != nil {
		return fail(err)
	}
	maps, err := s.console("info proc mappings", false, CommandSeconds*time.Second)
	if err != nil {
		return fail(err)
	}
	real, _ := filepath.EvalSymlinks(o.Path)
	if real == "" {
		real = o.Path
	}
	s.Base, s.HasBase = Base(maps, real)
	return s, nil
}

// read collects lines up to gdb's prompt; with waitStop, up to the prompt after a *stopped record.
func (s *Session) read(waitStop bool, limit time.Duration) ([]string, string, error) {
	var lines []string
	stopped := ""
	timer := time.NewTimer(limit)
	defer timer.Stop()
	for {
		select {
		case line, ok := <-s.lines:
			if !ok {
				tail := lines
				if len(tail) > 3 {
					tail = tail[len(tail)-3:]
				}
				return lines, stopped, fmt.Errorf("%w: %s", ErrGone, strings.Join(tail, " "))
			}
			lines = append(lines, line)
			if strings.HasPrefix(line, "*stopped") {
				stopped = line
			}
			if strings.HasPrefix(line, "(gdb)") && (!waitStop || stopped != "") {
				return lines, stopped, nil
			}
		case <-timer.C:
			return lines, stopped, errTimeout
		}
	}
}

var errTimeout = errors.New("timeout")

func (s *Session) send(command string) error {
	if s.closed {
		return ErrGone
	}
	_, err := s.in.WriteString(command + "\n")
	return err
}

// mi sends one MI command and reads its answer; an ^error record becomes an error with gdb's message.
func (s *Session) mi(command string, waitStop bool, limit time.Duration) ([]string, string, error) {
	if err := s.send(command); err != nil {
		return nil, "", err
	}
	lines, stopped, err := s.read(waitStop, limit)
	if err != nil {
		if errors.Is(err, errTimeout) {
			return lines, stopped, fmt.Errorf("gdb did not answer %q within %s", command, limit)
		}
		return lines, stopped, err
	}
	for _, l := range lines {
		if strings.HasPrefix(l, "^error") {
			return lines, stopped, fmt.Errorf("gdb: %s", ErrorOf(l))
		}
	}
	return lines, stopped, nil
}

func (s *Session) console(command string, waitStop bool, limit time.Duration) ([]string, error) {
	lines, _, err := s.mi("-interpreter-exec console "+strconv.Quote(command), waitStop, limit)
	return Console(lines), err
}

func (s *Session) begin() {
	s.mu.Lock()
	s.lastUsed = time.Now()
}

func (s *Session) end() {
	s.lastUsed = time.Now()
	s.mu.Unlock()
}

// Idle is how long the session has had no request.
func (s *Session) Idle() time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	return time.Since(s.lastUsed)
}

// Break sets a breakpoint at a runtime address.
func (s *Session) Break(address uint64) error {
	s.begin()
	defer s.end()
	_, _, err := s.mi(fmt.Sprintf("-break-insert *%#x", address), false, CommandSeconds*time.Second)
	return err
}

// Continue runs the program to its next stop. If it has not stopped after limit, gdb is interrupted (SIGINT to gdb,
// which stops the program) and the stop is answered with the reason "timeout"; the original waited forever.
func (s *Session) Continue(limit time.Duration) (Stop, error) {
	s.begin()
	defer s.end()
	if err := s.send("-exec-continue"); err != nil {
		return Stop{}, err
	}
	lines, stopped, err := s.read(true, limit)
	timedOut := false
	if errors.Is(err, errTimeout) {
		timedOut = true
		_ = s.cmd.Process.Signal(syscall.SIGINT)
		var more []string
		more, stopped, err = s.read(true, CommandSeconds*time.Second)
		lines = append(lines, more...)
	}
	if err != nil {
		return Stop{}, err
	}
	for _, l := range lines {
		if strings.HasPrefix(l, "^error") {
			return Stop{}, fmt.Errorf("gdb: %s", ErrorOf(l))
		}
	}
	st := ParseStop(stopped)
	if timedOut {
		st.Reason = "timeout"
	}
	return st, nil
}

// Register is a register's value as unsigned 64-bit hex ("0x…").
func (s *Session) Register(name string) (string, error) {
	s.begin()
	defer s.end()
	for _, c := range name {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return "", fmt.Errorf("no register %q", name)
		}
	}
	lines, _, err := s.mi("-data-evaluate-expression $"+name, false, CommandSeconds*time.Second)
	if err != nil {
		return "", err
	}
	v, ok := RegisterValue(Done(lines))
	if !ok {
		return "", fmt.Errorf("gdb gave no number for $%s", name)
	}
	return v, nil
}

// Read reads size bytes at a runtime address, as hex.
func (s *Session) Read(address uint64, size int) (string, error) {
	s.begin()
	defer s.end()
	if size < 0 || size > 1<<20 {
		return "", fmt.Errorf("read(): size %d is not between 0 and 1 MiB", size)
	}
	lines, _, err := s.mi(fmt.Sprintf("-data-read-memory-bytes %#x %d", address, size), false, CommandSeconds*time.Second)
	if err != nil {
		return "", err
	}
	c, ok := MemoryContents(Done(lines))
	if !ok {
		return "", fmt.Errorf("gdb read nothing at %#x", address)
	}
	return c, nil
}

// Frames are the function names on the stack, innermost first.
func (s *Session) Frames() ([]string, error) {
	s.begin()
	defer s.end()
	lines, _, err := s.mi("-stack-list-frames", false, CommandSeconds*time.Second)
	if err != nil {
		return nil, err
	}
	return Frames(Done(lines)), nil
}

// Close ends gdb (and the program): -gdb-exit, then a kill after 5 s, as debug.py's stop().
func (s *Session) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	_ = s.send("-gdb-exit")
	s.closed = true
	s.in.Close()
	done := make(chan struct{})
	go func() { _ = s.cmd.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		_ = syscall.Kill(-s.cmd.Process.Pid, syscall.SIGKILL)
		<-done
	}
}
