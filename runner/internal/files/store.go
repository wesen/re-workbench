// Package files keeps the files a page sends the runner, named by their SHA-256 (REWB-007 design doc §5). A binary
// from the page's OPFS or bundle reaches the runner this way; it is run from here, never from where it came from.
package files

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
)

// MaxSize is the largest file the store accepts.
const MaxSize = 512 << 20

var shaName = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Store is a folder of files named by their SHA-256 in lower-case hex.
type Store struct{ dir string }

// Open makes the folder if needed (mode 0700: only this user reads what pages sent).
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &Store{dir: dir}, nil
}

// ErrName is returned for a name that is not 64 lower-case hex digits.
var ErrName = errors.New("a file is named by its SHA-256: 64 lower-case hex digits")

// Path is where the file named sha is kept, and whether it is there.
func (s *Store) Path(sha string) (string, bool, error) {
	if !shaName.MatchString(sha) {
		return "", false, ErrName
	}
	p := filepath.Join(s.dir, sha)
	st, err := os.Stat(p)
	return p, err == nil && st.Mode().IsRegular(), nil
}

// Add keeps the bytes under the SHA-256 they hash to, and says what it is. A client that cannot hash before it sends
// (the bench worker: its door is synchronous, and the browser's SHA-256 is not) sends bytes this way.
func (s *Store) Add(r io.Reader) (string, int64, error) {
	tmp, err := os.CreateTemp(s.dir, "upload-*")
	if err != nil {
		return "", 0, err
	}
	defer os.Remove(tmp.Name())
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, MaxSize+1))
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", 0, err
	}
	if n > MaxSize {
		return "", 0, fmt.Errorf("the file is larger than %d MiB", MaxSize>>20)
	}
	sha := hex.EncodeToString(h.Sum(nil))
	if err := os.Chmod(tmp.Name(), 0o700); err != nil {
		return "", 0, err
	}
	return sha, n, os.Rename(tmp.Name(), filepath.Join(s.dir, sha))
}

// Put reads the bytes and keeps them under sha, if they hash to sha. The file is written beside its name and renamed,
// so a reader never sees half a file. Files are kept executable by their owner, because the runner runs binaries.
func (s *Store) Put(sha string, r io.Reader) (int64, error) {
	p, _, err := s.Path(sha)
	if err != nil {
		return 0, err
	}
	tmp, err := os.CreateTemp(s.dir, "upload-*")
	if err != nil {
		return 0, err
	}
	defer os.Remove(tmp.Name())
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, MaxSize+1))
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return 0, err
	}
	if n > MaxSize {
		return 0, fmt.Errorf("the file is larger than %d MiB", MaxSize>>20)
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != sha {
		return 0, fmt.Errorf("the bytes hash to %s, not to the name %s", got, sha)
	}
	if err := os.Chmod(tmp.Name(), 0o700); err != nil {
		return 0, err
	}
	return n, os.Rename(tmp.Name(), p)
}
