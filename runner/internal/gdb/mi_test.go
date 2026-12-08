package gdb

import "testing"

func TestParseStop(t *testing.T) {
	bp := ParseStop(`*stopped,reason="breakpoint-hit",disp="keep",bkptno="1",frame={addr="0x000055555555538c",func="frame_done",args=[],file="proto.c",line="40"},thread-id="1"`)
	if bp.Reason != "breakpoint" || bp.Addr == nil || *bp.Addr != "0x000055555555538c" || bp.Func == nil || *bp.Func != "frame_done" {
		t.Fatalf("breakpoint: %+v", bp)
	}
	ex := ParseStop(`*stopped,reason="exited",exit-code="012"`)
	if ex.Reason != "exited" || ex.Code == nil || *ex.Code != 10 || ex.Addr != nil {
		t.Fatalf("exit code is octal: %+v", ex)
	}
	ok := ParseStop(`*stopped,reason="exited-normally"`)
	if ok.Reason != "exited" || *ok.Code != 0 {
		t.Fatalf("exited-normally: %+v", ok)
	}
	sig := ParseStop(`*stopped,reason="signal-received",signal-name="SIGSEGV",signal-meaning="Segmentation fault",frame={addr="0x00007ffff7e3a0b5",func="??",args=[],from="/lib/x86_64-linux-gnu/libc.so.6"}`)
	if sig.Reason != "signal" || *sig.Signal != "SIGSEGV" || sig.Func != nil || *sig.From != "/lib/x86_64-linux-gnu/libc.so.6" {
		t.Fatalf("signal: %+v", sig)
	}
}

func TestRecords(t *testing.T) {
	if v, ok := RegisterValue(`^done,value="-1"`); !ok || v != "0xffffffffffffffff" {
		t.Fatalf("negative register: %s", v)
	}
	if v, ok := RegisterValue(`^done,value="33"`); !ok || v != "0x21" {
		t.Fatalf("register: %s", v)
	}
	if c, ok := MemoryContents(`^done,memory=[{begin="0x5555",offset="0x0",end="0x5557",contents="03e8"}]`); !ok || c != "03e8" {
		t.Fatalf("memory: %s", c)
	}
	if f := Frames(`^done,stack=[frame={level="0",addr="0x1",func="dispatch"},frame={level="1",addr="0x2",func="main"}]`); len(f) != 2 || f[1] != "main" {
		t.Fatalf("frames: %v", f)
	}
	if e := ErrorOf(`^error,msg="No symbol \"nope\" in current context."`); e != `No symbol "nope" in current context.` {
		t.Fatalf("error: %q", e)
	}
	if c := Console([]string{`~"0x555555554000     0x555555555000     0x1000        0x0  r--p   /tmp/x/proto\n"`, `^done`}); len(c) != 1 {
		t.Fatalf("console: %v", c)
	}
	b, ok := Base([]string{"          Start Addr           End Addr       Size     Offset  Perms  objfile\n",
		"      0x555555554000     0x555555555000     0x1000        0x0  r--p   /tmp/x/proto\n",
		"      0x555555555000     0x555555556000     0x1000     0x1000  r-xp   /tmp/x/proto\n"}, "/tmp/x/proto")
	if !ok || b != 0x555555554000 {
		t.Fatalf("base: %#x %v", b, ok)
	}
}
