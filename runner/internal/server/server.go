// Package server is the local runner's HTTP side (REWB-007 design doc §4, §5): the checks that keep other websites
// out (a token, the Host header, the Origin header), the abilities and folders it may use, the files a page sends,
// and the debug sessions. It also serves the app, when given its built folder.
package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wesen/re-workbench/runner/internal/files"
	"github.com/wesen/re-workbench/runner/internal/gdb"
)

// Version is the runner's protocol version, given by hello.
const Version = "0.1.0"

// Abilities are the original's (ninqlib/host.py ABILITIES) that involve running programs.
var Abilities = []string{"debug", "oracle", "printer-status", "print", "install", "sign"}

// Config is what the runner may do and for whom.
type Config struct {
	Port      int             // the port it listens on, for the Host check
	Token     string          // the pairing token
	Allow     map[string]bool // abilities (--allow)
	Read      []string        // folders whose files may be named by path (--read)
	Write     []string        // folders an op may write into (--write)
	Origins   []string        // pages served elsewhere that may use the runner (--origin)
	Dist      string          // the built app to serve, or ""
	State     string          // the runner's own folder (files, sessions)
	Gdb       string          // the gdb to run
	Continue  time.Duration   // how long continue waits by default
	MaxIdle   time.Duration   // a session with no request for this long is ended
	Sessions  int             // at most this many debug sessions at once
	Isolation bool            // send COOP/COEP with the app (SharedArrayBuffer for the page)
}

// Server is the runner.
type Server struct {
	cfg      Config
	files    *files.Store
	mu       sync.Mutex
	sessions map[int]*session
	next     int
}

type session struct {
	g   *gdb.Session
	dir string
}

// NewToken is 32 random bytes in base64url.
func NewToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// New makes a runner; the folders in Read and Write are made absolute and resolved.
func New(cfg Config) (*Server, error) {
	if cfg.Token == "" {
		return nil, errors.New("a runner needs a token")
	}
	if cfg.Continue == 0 {
		cfg.Continue = 30 * time.Second
	}
	if cfg.MaxIdle == 0 {
		cfg.MaxIdle = 10 * time.Minute
	}
	if cfg.Sessions == 0 {
		cfg.Sessions = 4
	}
	for _, list := range []*[]string{&cfg.Read, &cfg.Write} {
		for i, d := range *list {
			abs, err := filepath.Abs(d)
			if err != nil {
				return nil, err
			}
			if real, err := filepath.EvalSymlinks(abs); err == nil {
				abs = real
			}
			(*list)[i] = abs
		}
	}
	st, err := files.Open(filepath.Join(cfg.State, "files"))
	if err != nil {
		return nil, err
	}
	return &Server{cfg: cfg, files: st, sessions: map[int]*session{}}, nil
}

// --- answers ------------------------------------------------------------------------------------------------------

// Problem is an error with the original door's shape ({ ok: false, error, hint }) and an HTTP status.
type Problem struct {
	Status int
	Msg    string
	Hint   string
}

func (p *Problem) Error() string { return p.Msg }

func problem(status int, msg, hint string) *Problem { return &Problem{status, msg, hint} }

func answer(w http.ResponseWriter, value any, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		var p *Problem
		if !errors.As(err, &p) {
			p = problem(http.StatusInternalServerError, err.Error(), "")
		}
		w.WriteHeader(p.Status)
		body := map[string]any{"ok": false, "error": p.Msg}
		if p.Hint != "" {
			body["hint"] = p.Hint
		}
		_ = json.NewEncoder(w).Encode(body)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "value": value})
}

// --- the checks ---------------------------------------------------------------------------------------------------

func (s *Server) hosts() []string {
	p := strconv.Itoa(s.cfg.Port)
	return []string{"127.0.0.1:" + p, "localhost:" + p, "[::1]:" + p}
}

// allowedOrigin: the runner's own origin (the Host the request came to), or one given with --origin.
func (s *Server) allowedOrigin(origin, host string) bool {
	if origin == "http://"+host {
		return true
	}
	return slices.Contains(s.cfg.Origins, origin)
}

// Handler is the runner's HTTP handler: the checks around every route.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /runner/hello", s.hello)
	mux.HandleFunc("HEAD /runner/files/{sha}", s.hasFile)
	mux.HandleFunc("PUT /runner/files/{sha}", s.putFile)
	mux.HandleFunc("POST /runner/files", s.addFile)
	mux.HandleFunc("POST /runner/debug/start", s.debugStart)
	mux.HandleFunc("POST /runner/debug/{id}", s.debugStep)
	mux.HandleFunc("/runner/", func(w http.ResponseWriter, r *http.Request) {
		answer(w, nil, problem(http.StatusNotFound, fmt.Sprintf("The runner has no %s %s", r.Method, r.URL.Path), ""))
	})
	if s.cfg.Dist != "" {
		static := http.FileServer(http.Dir(s.cfg.Dist))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { // "GET /" would conflict with "/runner/"
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				http.Error(w, "the app's files are read with GET", http.StatusMethodNotAllowed)
				return
			}
			if s.cfg.Isolation {
				w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
				w.Header().Set("Cross-Origin-Embedder-Policy", "require-corp")
			}
			static.ServeHTTP(w, r)
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 1. Host: a name that resolves to 127.0.0.1 but is not ours is a DNS-rebinding page
		if !slices.Contains(s.hosts(), r.Host) {
			answer(w, nil, problem(http.StatusMisdirectedRequest, "This runner answers only at "+strings.Join(s.hosts(), ", "), ""))
			return
		}
		// 2. Origin: a browser says which page sent the request; only ours and those given with --origin
		origin := r.Header.Get("Origin")
		if origin != "" {
			if !s.allowedOrigin(origin, r.Host) {
				answer(w, nil, problem(http.StatusForbidden, "The page at "+origin+" may not use this runner", "Start the runner with --origin "+origin))
				return
			}
			if origin != "http://"+r.Host {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
			}
		}
		if r.Method == http.MethodOptions { // a CORS preflight carries no token
			w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST")
			w.Header().Set("Access-Control-Allow-Headers", "authorization, content-type")
			w.Header().Set("Access-Control-Max-Age", "600")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// 3. the token, on everything under /runner/ (the app's files are public)
		if strings.HasPrefix(r.URL.Path, "/runner/") {
			got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if subtle.ConstantTimeCompare([]byte(got), []byte(s.cfg.Token)) != 1 {
				answer(w, nil, problem(http.StatusUnauthorized, "The runner's token is missing or wrong", "Pair the page again with the URL the runner printed"))
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) need(ability string) error {
	if !s.cfg.Allow[ability] {
		return problem(http.StatusForbidden, fmt.Sprintf("'%s' is not allowed by this runner.", ability), "Start the runner with --allow "+ability)
	}
	return nil
}

// readable: path is inside a --read folder, after symbolic links are resolved.
func (s *Server) readable(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", problem(http.StatusNotFound, "No file "+path, "")
	}
	for _, root := range s.cfg.Read {
		if real == root || strings.HasPrefix(real, root+string(filepath.Separator)) {
			return real, nil
		}
	}
	return "", problem(http.StatusForbidden, path+" is outside the folders this runner may read", "Start the runner with --read <folder>")
}

// --- hello and files ------------------------------------------------------------------------------------------------

func (s *Server) hello(w http.ResponseWriter, r *http.Request) {
	allowed := []string{}
	for _, a := range Abilities {
		if s.cfg.Allow[a] {
			allowed = append(allowed, a)
		}
	}
	tools := map[string]any{}
	for name, bin := range map[string]string{"gdb": s.cfg.Gdb, "lldb": "lldb", "ipptool": "ipptool", "python": "python3"} {
		if p, err := exec.LookPath(bin); err == nil {
			tools[name] = p
		} else {
			tools[name] = nil
		}
	}
	answer(w, map[string]any{"version": Version, "platform": runtime.GOOS + "/" + runtime.GOARCH, "abilities": allowed, "tools": tools}, nil)
}

func (s *Server) hasFile(w http.ResponseWriter, r *http.Request) {
	_, ok, err := s.files.Path(r.PathValue("sha"))
	switch {
	case err != nil:
		w.WriteHeader(http.StatusBadRequest)
	case ok:
		w.WriteHeader(http.StatusOK)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (s *Server) putFile(w http.ResponseWriter, r *http.Request) {
	sha := r.PathValue("sha")
	n, err := s.files.Put(sha, r.Body)
	if err != nil {
		answer(w, nil, problem(http.StatusBadRequest, err.Error(), ""))
		return
	}
	answer(w, map[string]any{"sha256": sha, "size": n}, nil)
}

func (s *Server) addFile(w http.ResponseWriter, r *http.Request) {
	sha, n, err := s.files.Add(r.Body)
	if err != nil {
		answer(w, nil, problem(http.StatusBadRequest, err.Error(), ""))
		return
	}
	answer(w, map[string]any{"sha256": sha, "size": n}, nil)
}

// FileRef names a file the runner holds (by its SHA-256) or one in a --read folder (by path).
type FileRef struct {
	SHA256 string `json:"sha256,omitempty"`
	Path   string `json:"path,omitempty"`
}

func (s *Server) resolve(ref *FileRef) (string, error) {
	if ref.SHA256 != "" {
		p, ok, err := s.files.Path(ref.SHA256)
		if err != nil {
			return "", problem(http.StatusBadRequest, err.Error(), "")
		}
		if !ok {
			return "", problem(http.StatusNotFound, "The runner does not have the file "+ref.SHA256, "Send it first: PUT /runner/files/<sha256>")
		}
		return p, nil
	}
	if ref.Path != "" {
		return s.readable(ref.Path)
	}
	return "", problem(http.StatusBadRequest, "A file is given as { sha256 } or { path }", "")
}

// --- debug ----------------------------------------------------------------------------------------------------------

// StartRequest is POST /runner/debug/start.
type StartRequest struct {
	File  FileRef           `json:"file"`
	Args  []string          `json:"args"`
	Stdin *FileRef          `json:"stdin"`
	Env   map[string]string `json:"env"`
}

func readJSON(r *http.Request, into any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	if err := dec.Decode(into); err != nil {
		return problem(http.StatusBadRequest, "The request is not the JSON this route takes: "+err.Error(), "")
	}
	return nil
}

func (s *Server) debugStart(w http.ResponseWriter, r *http.Request) {
	value, err := s.startSession(r)
	answer(w, value, err)
}

func (s *Server) startSession(r *http.Request) (any, error) {
	if err := s.need("debug"); err != nil {
		return nil, err
	}
	var req StartRequest
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	path, err := s.resolve(&req.File)
	if err != nil {
		return nil, err
	}
	stdin := ""
	if req.Stdin != nil {
		if stdin, err = s.resolve(req.Stdin); err != nil {
			return nil, err
		}
	}
	s.mu.Lock()
	if len(s.sessions) >= s.cfg.Sessions {
		s.mu.Unlock()
		return nil, problem(http.StatusTooManyRequests, fmt.Sprintf("The runner has %d debug sessions already", s.cfg.Sessions), "Stop one first")
	}
	s.next++
	id := s.next
	s.mu.Unlock()
	dir, err := os.MkdirTemp(filepath.Join(s.cfg.State), fmt.Sprintf("session-%d-*", id))
	if err != nil {
		return nil, err
	}
	g, err := gdb.Start(gdb.Options{Gdb: s.cfg.Gdb, Path: path, Args: req.Args, Stdin: stdin, Env: req.Env, Dir: dir})
	if err != nil {
		os.RemoveAll(dir)
		return nil, problem(http.StatusBadGateway, err.Error(), "")
	}
	s.mu.Lock()
	s.sessions[id] = &session{g: g, dir: dir}
	s.mu.Unlock()
	var base any
	if g.HasBase {
		base = "0x" + strconv.FormatUint(g.Base, 16)
	}
	return map[string]any{"id": id, "base": base, "path": path}, nil
}

// StepRequest is POST /runner/debug/<id>.
type StepRequest struct {
	What    string   `json:"what"`
	Address *string  `json:"address"` // "0x…" (a runtime address)
	Size    int      `json:"size"`
	Name    string   `json:"name"`
	Seconds *float64 `json:"seconds"`
}

func parseAddress(a *string) (uint64, error) {
	if a == nil {
		return 0, problem(http.StatusBadRequest, "This step needs an address", "")
	}
	v, err := strconv.ParseUint(strings.TrimPrefix(*a, "0x"), 16, 64)
	if err != nil {
		return 0, problem(http.StatusBadRequest, "An address is hex: "+*a, "")
	}
	return v, nil
}

func (s *Server) debugStep(w http.ResponseWriter, r *http.Request) {
	value, err := s.step(r)
	answer(w, value, err)
}

func (s *Server) step(r *http.Request) (any, error) {
	if err := s.need("debug"); err != nil {
		return nil, err
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return nil, problem(http.StatusNotFound, "No debug session "+r.PathValue("id"), "")
	}
	var req StepRequest
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	s.mu.Lock()
	sess := s.sessions[id]
	s.mu.Unlock()
	if sess == nil {
		return nil, problem(http.StatusNotFound, fmt.Sprintf("No debug session %d (it ended, or the runner started again)", id), "")
	}
	g := sess.g
	fail := func(err error) error { return problem(http.StatusBadGateway, err.Error(), "") }
	switch req.What {
	case "break":
		a, err := parseAddress(req.Address)
		if err != nil {
			return nil, err
		}
		if err := g.Break(a); err != nil {
			return nil, fail(err)
		}
		return map[string]any{}, nil
	case "continue":
		limit := s.cfg.Continue
		if req.Seconds != nil && *req.Seconds > 0 && *req.Seconds <= 600 {
			limit = time.Duration(*req.Seconds * float64(time.Second))
		}
		st, err := g.Continue(limit)
		if err != nil {
			return nil, fail(err)
		}
		return st, nil
	case "register":
		v, err := g.Register(req.Name)
		if err != nil {
			return nil, fail(err)
		}
		return v, nil
	case "read":
		a, err := parseAddress(req.Address)
		if err != nil {
			return nil, err
		}
		v, err := g.Read(a, req.Size)
		if err != nil {
			return nil, fail(err)
		}
		return v, nil
	case "frames":
		v, err := g.Frames()
		if err != nil {
			return nil, fail(err)
		}
		return v, nil
	case "stop":
		s.end(id)
		return nil, nil
	}
	return nil, problem(http.StatusBadRequest, fmt.Sprintf("debug: no step %q", req.What), "break, continue, register, read, frames, stop")
}

func (s *Server) end(id int) {
	s.mu.Lock()
	sess := s.sessions[id]
	delete(s.sessions, id)
	s.mu.Unlock()
	if sess != nil {
		sess.g.Close()
		os.RemoveAll(sess.dir)
	}
}

// Reap ends sessions that have had no request for MaxIdle; the command calls it every minute.
func (s *Server) Reap() {
	s.mu.Lock()
	var idle []int
	for id, sess := range s.sessions {
		if sess.g.Idle() > s.cfg.MaxIdle {
			idle = append(idle, id)
		}
	}
	s.mu.Unlock()
	for _, id := range idle {
		s.end(id)
	}
}

// Close ends every session (the runner is exiting).
func (s *Server) Close() {
	s.mu.Lock()
	ids := make([]int, 0, len(s.sessions))
	for id := range s.sessions {
		ids = append(ids, id)
	}
	s.mu.Unlock()
	for _, id := range ids {
		s.end(id)
	}
}
