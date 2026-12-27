package engine

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/Joaopedroaquino/yamabiko/internal/check"
	"github.com/Joaopedroaquino/yamabiko/internal/home"
	"github.com/Joaopedroaquino/yamabiko/internal/tape"
)

// blink is how often a tape that is open is read again. A person does not notice less than this.
const blink = 200 * time.Millisecond

// Kept is a tape in the folder of Yamabiko.
type Kept struct {
	Path    string    `json:"path"`
	Name    string    `json:"name"`
	At      time.Time `json:"at"`
	Changed time.Time `json:"changed"`
	Size    int64     `json:"size"`
}

// Opened is a tape with what it has until now.
type Opened struct {
	Header  tape.Header  `json:"header"`
	Entries []tape.Entry `json:"entries"`
}

type tapeEvent struct {
	Path  string     `json:"path"`
	Entry tape.Entry `json:"entry"`
}

// Tapes are the ones in the folder, with the newest first.
func (e *Engine) Tapes() ([]Kept, error) {
	dir, err := home.Tapes()
	if err != nil {
		return nil, err
	}
	all := []Kept{}
	files, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return all, nil
	}
	for _, f := range files {
		if filepath.Ext(f.Name()) != ".jsonl" {
			continue
		}
		if k, err := kept(filepath.Join(dir, f.Name())); err == nil {
			all = append(all, k)
		}
	}
	slices.SortFunc(all, func(a, b Kept) int { return b.At.Compare(a.At) })
	return all, err
}

func kept(path string) (Kept, error) {
	f, err := os.Open(path)
	if err != nil {
		return Kept{}, err
	}
	defer func() { _ = f.Close() }()
	r, err := tape.NewReader(f)
	if err != nil {
		return Kept{}, err
	}
	info, err := f.Stat()
	if err != nil {
		return Kept{}, err
	}
	return Kept{Path: path, Name: r.Header.Name, At: r.Header.At, Changed: info.ModTime(), Size: info.Size()}, nil
}

// OpenTape reads a tape and follows it, so that a conversation of another program is seen as it happens.
func (e *Engine) OpenTape(path string) (Opened, error) {
	e.CloseTape(path)
	f, err := os.Open(path)
	if err != nil {
		return Opened{}, err
	}
	r, err := tape.NewReader(f)
	if err != nil {
		_ = f.Close()
		return Opened{}, err
	}
	o := Opened{Header: r.Header, Entries: []tape.Entry{}}
	for {
		entry, err := r.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			_ = f.Close()
			return o, err
		}
		o.Entries = append(o.Entries, entry)
	}
	ctx, stop := context.WithCancel(context.Background()) //nolint:gosec // CloseTape and stop call it
	e.mu.Lock()
	e.following[path] = stop
	e.mu.Unlock()
	go func() {
		defer func() { _ = f.Close() }()
		for {
			entry, err := r.Next()
			switch {
			case err == nil:
				e.emit("tape", tapeEvent{path, entry})
				continue
			case !errors.Is(err, io.EOF):
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(blink):
			}
		}
	}()
	return o, nil
}

// CloseTape stops following.
func (e *Engine) CloseTape(path string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if stop := e.following[path]; stop != nil {
		stop()
		delete(e.following, path)
	}
}

// DeleteTape only deletes from the folder of Yamabiko.
func (e *Engine) DeleteTape(path string) error {
	dir, err := home.Tapes()
	if err != nil {
		return err
	}
	if filepath.Dir(filepath.Clean(path)) != filepath.Clean(dir) || !strings.HasSuffix(path, ".jsonl") {
		return errors.New("yamabiko only deletes its own tapes")
	}
	e.CloseTape(path)
	return os.Remove(path)
}

// SaveTape writes what was said in a conversation. Without a path, it goes to the folder of Yamabiko.
func (e *Engine) SaveTape(id, path string) error {
	s, err := e.session(id)
	if err != nil {
		return err
	}
	if path == "" {
		if path, err = home.Tape(s.Tape.Header().Name, time.Now()); err != nil {
			return err
		}
	}
	f, err := home.Create(path)
	if err != nil {
		return err
	}
	return errors.Join(tape.Write(f, s.Tape.Header(), s.Tape.Entries()), f.Close())
}

// Check asks a server what is in a tape, and compares.
func (e *Engine) Check(ctx context.Context, id, path string, shape bool, ignore []string) ([]check.Result, error) {
	s, err := e.session(id)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	_, entries, err := tape.Read(f)
	if err != nil {
		return nil, err
	}
	results := []check.Result{}
	err = check.Run(ctx, s, entries, check.How{Shape: shape, Ignore: ignore}, func(r check.Result) { results = append(results, r) })
	return results, err
}
