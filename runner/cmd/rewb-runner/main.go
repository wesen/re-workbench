// rewb-runner: the local runner of the re-workbench (decision D15, REWB-007). It runs what a browser cannot (gdb,
// later the vendor engine and printing) for the bench worker, and can serve the app itself.
//
//	rewb-runner --allow debug --dist web/dist
//
// prints a URL with a pairing token; opening it pairs the page with the runner. A page served elsewhere is allowed with
// --origin and paired by pasting the URL and token into its Runner settings.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/wesen/re-workbench/runner/internal/server"
)

type list []string

func (l *list) String() string { return strings.Join(*l, ",") }
func (l *list) Set(v string) error {
	for p := range strings.SplitSeq(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			*l = append(*l, p)
		}
	}
	return nil
}

func main() {
	var allow, read, write, origins list
	port := flag.Int("port", 7714, "the port on 127.0.0.1 (0: any free port)")
	flag.Var(&allow, "allow", "abilities: "+strings.Join(server.Abilities, ", ")+" (repeat or separate with commas)")
	flag.Var(&read, "read", "a folder whose files may be named by path (repeatable)")
	flag.Var(&write, "write", "a folder an op may write into (repeatable)")
	flag.Var(&origins, "origin", "a page served elsewhere that may use the runner, e.g. http://localhost:5173 (repeatable)")
	dist := flag.String("dist", "", "the built app (web/dist) to serve at /")
	isolate := flag.Bool("isolate", false, "serve the app with COOP/COEP (SharedArrayBuffer for the page)")
	state := flag.String("state", "", "the runner's own folder (default: the user cache folder/rewb-runner)")
	gdbPath := flag.String("gdb", "gdb", "the gdb to run")
	flag.Parse()

	allowed := map[string]bool{}
	for _, a := range allow {
		known := false
		for _, k := range server.Abilities {
			known = known || k == a
		}
		if !known {
			log.Fatalf("no ability %q (known: %s)", a, strings.Join(server.Abilities, ", "))
		}
		allowed[a] = true
	}
	if *state == "" {
		cache, err := os.UserCacheDir()
		if err != nil {
			log.Fatal(err)
		}
		*state = filepath.Join(cache, "rewb-runner")
	}
	if *dist != "" {
		if st, err := os.Stat(filepath.Join(*dist, "index.html")); err != nil || !st.Mode().IsRegular() {
			log.Fatalf("%s has no index.html: build the app first (cd web && pnpm build)", *dist)
		}
	}

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatal(err)
	}
	actual := ln.Addr().(*net.TCPAddr).Port
	token := server.NewToken()
	srv, err := server.New(server.Config{Port: actual, Token: token, Allow: allowed, Read: read, Write: write, Origins: origins,
		Dist: *dist, State: *state, Gdb: *gdbPath, Isolation: *isolate})
	if err != nil {
		log.Fatal(err)
	}

	base := fmt.Sprintf("http://127.0.0.1:%d", actual)
	fmt.Printf("rewb-runner %s on %s\n", server.Version, base)
	if *dist != "" {
		fmt.Printf("  open:    %s/#runner=%s\n", base, token)
	}
	fmt.Printf("  token:   %s   (for a page served elsewhere: its Runner settings, with %s)\n", token, base)
	fmt.Printf("  allowed: %s\n", strings.Join(allow, ", "))
	if len(origins) > 0 {
		fmt.Printf("  origins: %s\n", strings.Join(origins, ", "))
	}

	hs := &http.Server{Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		t := time.NewTicker(time.Minute)
		for range t.C {
			srv.Reap()
		}
	}()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = hs.Shutdown(ctx)
	}()
	if err := hs.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Print(err)
	}
	srv.Close()
}
