// The Go API's settings: an API and nothing else. No web routes, sessions or pages: the
// Next.js app and the phone talk to it over HTTP with bearer tokens, as they do to apps/api.
package bootstrap

import (
	"errors"
	"net/http"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
	"go.laravel.com/db/sqlite"
	"go.laravel.com/web"

	"app/commands"
	"app/database/migrations"
	"app/database/seeders"
	"app/routes"
)

func Options() laravel.Options {
	return laravel.Options{
		Routes: laravel.Routes{
			API:    routes.API,
			Health: "/up",
		},
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {},
		Errors:     web.Errors{Render: render},

		Drivers:    []db.Driver{sqlite.Driver, postgres.Driver},
		Migrations: migrations.All,
		Seeders:    seeders.All,
		Commands:   commands.All,
	}
}

// render answers every error the framework catches (an unknown route, a body that isn't
// JSON, too many requests) the way Nevela's API does: {"error": "..."}, with "issues" for
// a field's problems.
func render(r *web.Request, err error) *web.Response {
	status := web.StatusOf(err)
	body := map[string]any{"error": web.PublicMessage(r, err)}
	if invalid, ok := errors.AsType[*web.InputError](err); ok {
		issues := []map[string]string{}
		for _, field := range invalid.Fields {
			for _, message := range field.Messages {
				issues = append(issues, map[string]string{"path": field.Field, "message": message})
			}
		}
		body["issues"] = issues
	}
	res := web.JSON(body).WithStatus(status)
	if headed, ok := errors.AsType[interface {
		error
		Header() http.Header
	}](err); ok {
		for key, values := range headed.Header() {
			for _, value := range values {
				res = res.WithHeader(key, value)
			}
		}
	}

	return res
}
