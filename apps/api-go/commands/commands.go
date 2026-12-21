package commands

import (
	"context"
	"encoding/json"
	"errors"

	laravel "go.laravel.com"
	"go.laravel.com/console"

	"app/nevela"
)

var All = []laravel.Command{
	&Seal{},
}

// Seal checks the activity log's seal, as `php nevela deploy:check` does with Chain::verify(),
// and prints what it found as one JSON line after "SEAL ". It fails when the seal is broken.
type Seal struct{}

func (*Seal) Name() string        { return "nevela:seal" }
func (*Seal) Description() string { return "Check that nobody changed the activity log" }

func (*Seal) Run(ctx context.Context, c *console.Console) error {
	verdict, err := nevela.Verify(ctx)
	if err != nil {
		return err
	}
	line, _ := json.Marshal(verdict)
	c.Line("SEAL " + string(line))
	if !verdict.OK {
		return errors.New(verdict.Message)
	}

	return nil
}
