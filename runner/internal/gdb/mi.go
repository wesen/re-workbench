// Package gdb drives gdb's machine interface (MI) for a debug session, the process half of the original's
// ninqlib/debug.py GdbSession (REWB-007 design doc §1, §6). What the stops mean in terms of the binary (the static pc,
// the function, a pattern's holes) is worked out by the bench worker, not here.
package gdb

import (
	"regexp"
	"strconv"
	"strings"
)

// Stop is what gdb said when the program stopped: its fields, raw, plus the original's names for the reasons.
type Stop struct {
	Reason string  `json:"reason"`           // breakpoint, signal, exited, timeout, or gdb's own reason
	Raw    string  `json:"raw"`              // gdb's reason, as it printed it
	Addr   *string `json:"addr"`             // the pc, as a runtime address ("0x…"), when the program is still there
	Signal *string `json:"signal,omitempty"` // signal-name
	From   *string `json:"from,omitempty"`   // the image the pc is in, when gdb says
	Func   *string `json:"func,omitempty"`   // gdb's name for the function, when it knows one
	Code   *int    `json:"code,omitempty"`   // exit code, for exited
}

var (
	reReason = regexp.MustCompile(`reason="([^"]+)"`)
	reAddr   = regexp.MustCompile(`addr="(0x[0-9a-f]+)"`)
	reSignal = regexp.MustCompile(`signal-name="([^"]+)"`)
	reFrom   = regexp.MustCompile(`from="([^"]+)"`)
	reFunc   = regexp.MustCompile(`func="([^"]+)"`)
	reExit   = regexp.MustCompile(`exit-code="(\d+)"`)
	reMsg    = regexp.MustCompile(`msg="((?:[^"\\]|\\.)*)"`)
	reValue  = regexp.MustCompile(`value="(-?\d+|0x[0-9a-f]+)`)
	reMemory = regexp.MustCompile(`contents="([0-9a-f]*)"`)
	reFrames = regexp.MustCompile(`func="([^"]+)"`)
)

func find(re *regexp.Regexp, s string) *string {
	if m := re.FindStringSubmatch(s); m != nil {
		return &m[1]
	}
	return nil
}

// ParseStop reads a *stopped record, as debug.py's resume() does: breakpoint-hit is "breakpoint", signal-received is
// "signal", exited-normally and exited are "exited" with the exit code (gdb prints it in octal).
func ParseStop(line string) Stop {
	raw := "stopped"
	if r := find(reReason, line); r != nil {
		raw = *r
	}
	s := Stop{Raw: raw, Signal: find(reSignal, line), From: find(reFrom, line)}
	switch raw {
	case "exited-normally", "exited":
		code := 0
		if c := find(reExit, line); c != nil {
			if v, err := strconv.ParseInt(*c, 8, 32); err == nil {
				code = int(v)
			}
		}
		s.Reason, s.Code, s.Signal, s.From = "exited", &code, nil, nil
		return s
	case "breakpoint-hit":
		s.Reason = "breakpoint"
	case "signal-received":
		s.Reason = "signal"
	default:
		s.Reason = raw
	}
	s.Addr = find(reAddr, line)
	if f := find(reFunc, line); f != nil && *f != "??" {
		s.Func = f
	}
	return s
}

// ErrorOf is gdb's message in an ^error record, unquoted.
func ErrorOf(line string) string {
	if m := find(reMsg, line); m != nil {
		if u, err := strconv.Unquote(`"` + *m + `"`); err == nil {
			return u
		}
		return *m
	}
	return line
}

// Console is the text of the ~"…" stream records (console output), unquoted; gdb quotes them as C strings.
func Console(lines []string) []string {
	var out []string
	for _, l := range lines {
		if strings.HasPrefix(l, "~") {
			if u, err := strconv.Unquote(l[1:]); err == nil {
				out = append(out, u)
			}
		}
	}
	return out
}

// Done is the ^done record among lines, or "".
func Done(lines []string) string {
	for _, l := range lines {
		if strings.HasPrefix(l, "^done") {
			return l
		}
	}
	return ""
}

// RegisterValue reads -data-evaluate-expression's value as an unsigned 64-bit number in hex ("0x…"), as debug.py's
// register() masks it to 64 bits. ok is false when gdb printed no number.
func RegisterValue(done string) (string, bool) {
	v := find(reValue, done)
	if v == nil {
		return "", false
	}
	var u uint64
	if strings.HasPrefix(*v, "0x") {
		x, err := strconv.ParseUint((*v)[2:], 16, 64)
		if err != nil {
			return "", false
		}
		u = x
	} else if strings.HasPrefix(*v, "-") {
		x, err := strconv.ParseInt(*v, 10, 64)
		if err != nil {
			return "", false
		}
		u = uint64(x)
	} else {
		x, err := strconv.ParseUint(*v, 10, 64)
		if err != nil {
			return "", false
		}
		u = x
	}
	return "0x" + strconv.FormatUint(u, 16), true
}

// MemoryContents is -data-read-memory-bytes' contents, in hex.
func MemoryContents(done string) (string, bool) {
	c := find(reMemory, done)
	if c == nil {
		return "", false
	}
	return *c, true
}

// Frames are the function names of -stack-list-frames, innermost first.
func Frames(done string) []string {
	out := []string{}
	for _, m := range reFrames.FindAllStringSubmatch(done, -1) {
		out = append(out, m[1])
	}
	return out
}

// Base is the start of the first mapping of path at file offset 0, from `info proc mappings` (debug.py: the slide is
// this base minus the binary's static base).
func Base(console []string, path string) (uint64, bool) {
	for _, text := range console {
		for l := range strings.SplitSeq(text, "\n") {
			f := strings.Fields(l)
			if len(f) < 5 || !strings.Contains(l, path) {
				continue
			}
			if f[3] != "0x0" {
				continue
			}
			if v, err := strconv.ParseUint(strings.TrimPrefix(f[0], "0x"), 16, 64); err == nil {
				return v, true
			}
		}
	}
	return 0, false
}
