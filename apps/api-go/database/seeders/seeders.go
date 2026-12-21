package seeders

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	laravel "go.laravel.com"
	"go.laravel.com/db"
	"go.laravel.com/hash"

	"app/nevela"
)

var All = []laravel.Seeder{
	{Name: "contract", Run: contract},
}

// contract adds the people contract/fixture.json names, as apps/api's ContractSeeder does,
// for `node contract/run.mjs`. CONTRACT_FIXTURE says where the file is; it is found from
// this app's folder otherwise.
func contract(ctx context.Context) error {
	path := os.Getenv("CONTRACT_FIXTURE")
	if path == "" {
		path = filepath.Join("..", "..", "contract", "fixture.json")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var fixture struct {
		Password string `json:"password"`
		Users    map[string]struct {
			Name  string `json:"name"`
			Email string `json:"email"`
			Role  string `json:"role"`
		} `json:"users"`
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		return err
	}
	password, err := hash.Make(ctx, fixture.Password)
	if err != nil {
		return err
	}
	now := nevela.Store(nevela.Now())
	for key, person := range fixture.Users {
		id := nevela.NewID()
		if _, err := db.Exec(ctx, `insert into users (id, name, email, password, active, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?)`,
			id, person.Name, person.Email, password, true, now, now); err != nil {
			return err
		}
		if granted, err := nevela.Grant(ctx, id, person.Role); err != nil {
			return err
		} else if !granted {
			return errors.New("fixture user " + key + " has a role there is none of: " + person.Role)
		}
	}

	return nil
}
