// The Go API's settings: an API and nothing else. No web routes, sessions or pages: the
// Next.js app and the phone talk to it over HTTP with bearer tokens, as they do to apps/api.
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
	"go.laravel.com/db/sqlite"
	"go.laravel.com/web"

	"app/commands"
	"app/database/migrations"
	"app/database/seeders"
	"app/nevela"
	"app/routes"
)

func Options() laravel.Options {
	return laravel.Options{
		Routes: laravel.Routes{
			API:    routes.API,
			Health: "/up",
		},
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			// Scanners' probes and blocked addresses, before anything else.
			m.API.Append(nevela.Shield{})
		},
		Errors: web.Errors{Render: nevela.RenderError},

		Drivers:    []db.Driver{sqlite.Driver, postgres.Driver},
		Migrations: migrations.All,
		Seeders:    seeders.All,
		Commands:   commands.All,
	}
}
