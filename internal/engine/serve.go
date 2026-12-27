// Package engine does what the app asks. It speaks JSON, one object per line, over the standard input
// and output. There is no port, so nothing else on the computer can ask.
package engine

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"

	"github.com/Joaopedroaquino/yamabiko/internal/client"
	"github.com/Joaopedroaquino/yamabiko/internal/project"
)

type request struct {
	ID     int             `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type response struct {
	ID     int    `json:"id,omitempty"`
	Result any    `json:"result,omitempty"`
	Error  string `json:"error,omitempty"`
	Event  string `json:"event,omitempty"`
	Data   any    `json:"data,omitempty"`
}

type method func(ctx context.Context, params json.RawMessage) (any, error)

// on reads the parameters of a method.
func on[P any](do func(ctx context.Context, p P) (any, error)) method {
	return func(ctx context.Context, params json.RawMessage) (any, error) {
		var p P
		if len(params) > 0 {
			if err := json.Unmarshal(params, &p); err != nil {
				return nil, fmt.Errorf("this cannot be read: %w", err)
			}
		}
		return do(ctx, p)
	}
}

type (
	none  struct{}
	where struct {
		Path string `json:"path"`
	}
	saving struct {
		Path   string        `json:"path"`
		Was    string        `json:"was"`
		Server project.Named `json:"server"`
	}
	naming struct {
		Path string `json:"path"`
		Name string `json:"name"`
	}
	inSession struct {
		Session string   `json:"session"`
		Kind    string   `json:"kind"`
		Path    string   `json:"path"`
		Shape   bool     `json:"shape"`
		Ignore  []string `json:"ignore"`
	}
	asking struct {
		Session string          `json:"session"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
	}
	replying struct {
		Ask   int          `json:"ask"`
		Reply client.Reply `json:"reply"`
	}
)

// methods is everything that the app can ask.
func (e *Engine) methods() map[string]method {
	type ctx = context.Context
	return map[string]method{
		"hello":        on(func(ctx, none) (any, error) { return e.Hello() }),
		"openProject":  on(func(_ ctx, p where) (any, error) { return e.OpenProject(p.Path) }),
		"newProject":   on(func(_ ctx, p where) (any, error) { return e.NewProject(p.Path) }),
		"forget":       on(func(_ ctx, p where) (any, error) { return true, e.Forget(p.Path) }),
		"saveServer":   on(func(_ ctx, p saving) (any, error) { return e.SaveServer(p.Path, p.Was, p.Server) }),
		"removeServer": on(func(_ ctx, p naming) (any, error) { return e.RemoveServer(p.Path, p.Name) }),
		"variables":    on(func(_ ctx, p map[string]Variables) (any, error) { e.SetVariables(p); return true, nil }),

		"connect":    on(func(c ctx, p Connecting) (any, error) { return e.Connect(c, p) }),
		"disconnect": on(func(_ ctx, p inSession) (any, error) { e.Disconnect(p.Session); return true, nil }),
		"list":       on(func(c ctx, p inSession) (any, error) { return e.List(c, p.Session, p.Kind) }),
		"request":    on(func(c ctx, p asking) (any, error) { return e.Request(c, p.Session, p.Method, p.Params) }),
		"reply":      on(func(_ ctx, p replying) (any, error) { return true, e.Reply(p.Ask, p.Reply) }),

		"listen":        on(func(_ ctx, p naming) (any, error) { return e.Listen(p.Path, p.Name) }),
		"stopListening": on(func(_ ctx, p naming) (any, error) { e.StopListening(p.Path, p.Name); return true, nil }),

		"tapes":      on(func(ctx, none) (any, error) { return e.Tapes() }),
		"openTape":   on(func(_ ctx, p where) (any, error) { return e.OpenTape(p.Path) }),
		"closeTape":  on(func(_ ctx, p where) (any, error) { e.CloseTape(p.Path); return true, nil }),
		"deleteTape": on(func(_ ctx, p where) (any, error) { return true, e.DeleteTape(p.Path) }),
		"saveTape":   on(func(_ ctx, p inSession) (any, error) { return true, e.SaveTape(p.Session, p.Path) }),
		"check":      on(func(c ctx, p inSession) (any, error) { return e.Check(c, p.Session, p.Path, p.Shape, p.Ignore) }),
	}
}

// Serve answers until the input ends. Then it stops every server that it started.
func (e *Engine) Serve(ctx context.Context, in io.Reader, out io.Writer) error {
	ctx, stop := context.WithCancel(ctx)
	var running sync.WaitGroup
	defer running.Wait()
	defer e.stop()
	defer stop()

	var writing, counting sync.Mutex
	cancels := map[int]context.CancelFunc{}
	encoder := json.NewEncoder(out)
	encoder.SetEscapeHTML(false)
	send := func(r response) {
		writing.Lock()
		defer writing.Unlock()
		_ = encoder.Encode(r)
	}
	e.emit = func(event string, data any) { send(response{Event: event, Data: data}) }
	methods := e.methods()

	lines := bufio.NewReader(in)
	for {
		line, err := lines.ReadBytes('\n')
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		var req request
		if err := json.Unmarshal(line, &req); err != nil {
			return fmt.Errorf("this is not a request: %w", err)
		}
		if req.Method == "cancel" {
			var p struct {
				Request int `json:"request"`
			}
			_ = json.Unmarshal(req.Params, &p)
			counting.Lock()
			if cancel := cancels[p.Request]; cancel != nil {
				cancel()
			}
			counting.Unlock()
			send(response{ID: req.ID, Result: true})
			continue
		}
		do := methods[req.Method]
		if do == nil {
			send(response{ID: req.ID, Error: fmt.Sprintf("there is no %q", req.Method)})
			continue
		}
		one, cancel := context.WithCancel(ctx)
		counting.Lock()
		cancels[req.ID] = cancel
		counting.Unlock()
		answer := func() {
			result, err := do(one, req.Params)
			counting.Lock()
			delete(cancels, req.ID)
			counting.Unlock()
			cancel()
			switch {
			case errors.Is(err, context.Canceled):
				send(response{ID: req.ID, Error: "stopped"})
			case err != nil:
				send(response{ID: req.ID, Error: err.Error()})
			default:
				send(response{ID: req.ID, Result: result})
			}
		}
		if req.Method == "variables" { // the next line can already need them
			answer()
		} else {
			running.Go(answer)
		}
	}
}
