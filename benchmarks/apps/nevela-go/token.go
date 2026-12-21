package main

import (
	"context"
	"time"

	"go.laravel.com/console"
	"go.laravel.com/db"
	"go.laravel.com/hash"

	"app/nevela"
)

// Token is bench:token, as the PHP apps have it: an admin named Bench, made once, and a token
// for k6 that lasts the whole run.
type Token struct{}

func (*Token) Name() string        { return "bench:token" }
func (*Token) Description() string { return "A sign-in token for the benchmark" }

func (*Token) Run(ctx context.Context, c *console.Console) error {
	user, err := nevela.FindUserByEmail(ctx, "bench@example.com")
	if err != nil {
		return err
	}
	if user == nil {
		password, err := hash.Make(ctx, nevela.Random(40))
		if err != nil {
			return err
		}
		now := nevela.Store(nevela.Now())
		user = &nevela.User{ID: nevela.NewID(), Name: "Bench", Email: "bench@example.com", Active: true}
		if _, err := db.Exec(ctx, `insert into users (id, name, email, password, active, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?)`,
			user.ID, user.Name, user.Email, password, true, now, now); err != nil {
			return err
		}
		if _, err := nevela.Grant(ctx, user.ID, "ADMIN"); err != nil {
			return err
		}
	}
	token, err := nevela.IssueToken(ctx, user, "bench", 24*time.Hour)
	if err != nil {
		return err
	}
	c.Line(token)

	return nil
}
