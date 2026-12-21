package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers"
	"app/nevela"
)

// API is every route under /api, the paths apps/api answers.
func API(route *routing.Router, cfg *config.Config) {
	route.Get("/auth/config", handlers.Config)
	route.Post("/auth/token", handlers.SignIn)
	route.Post("/auth/refresh", handlers.Refresh)

	route.Middleware(nevela.Bearer{}).Group(func(route *routing.Router) {
		route.Get("/auth/me", handlers.Me)
		route.Delete("/auth/token", handlers.SignOut)

		route.Post("/categories", handlers.StoreCategory)

		route.Get("/products", handlers.IndexProducts)
		route.Post("/products", handlers.StoreProduct)
		route.Get("/products/{product}", handlers.ShowProduct)
		route.Patch("/products/{product}", handlers.UpdateProduct)
		route.Delete("/products/{product}", handlers.DestroyProduct)

		route.Post("/_nevela/trash/{slug}/{id}/restore", handlers.Restore)
		route.Get("/_nevela/activity", handlers.Activity)
	})
}
