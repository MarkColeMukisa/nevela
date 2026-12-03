// Nevela on Laravel Go, for the speed rally: the products API the PHP Nevela app generates
// (name, sku, description, price, stock, active), on apps/api-go's sign-in, permissions,
// block list and sealed activity log. Only the products are written here; everything a
// request passes through on the way is apps/api-go's, unchanged.
package main

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/database/migrations"
	"app/nevela"
)

func main() {
	laravel.Run(laravel.Options{
		Routes: laravel.Routes{API: routes, Health: "/up"},
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			m.API.Append(nevela.Shield{})
		},
		Errors:     web.Errors{Render: nevela.RenderError},
		Drivers:    []db.Driver{postgres.Driver},
		Migrations: benchMigrations(),
		Commands:   []laravel.Command{&Token{}},
	})
}

func routes(route *routing.Router, cfg *config.Config) {
	route.Middleware(nevela.Bearer{}).Group(func(route *routing.Router) {
		route.Get("/products", index)
		route.Post("/products", store)
		route.Get("/products/{product}", show)
	})
}

// benchMigrations is every apps/api-go migration but its own catalog, and the rally's
// products table, made exactly as the PHP apps make it (run.sh compares them).
func benchMigrations() []db.Migration {
	var all []db.Migration
	for _, migration := range migrations.All {
		if migration.Name != migrations.Catalog {
			all = append(all, migration)
		}
	}

	return append(all, db.Migration{Name: "2026_12_03_100000_create_products_table", Run: createProducts})
}
