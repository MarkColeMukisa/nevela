package nevela

import (
	"errors"
	"net/http"

	"go.laravel.com/web"
)

// RenderError answers every error the framework catches (an unknown route, a body that
// isn't JSON, too many requests) the way Nevela's API does: {"error": "..."}, with
// "issues" for a field's problems. It is the app's web.Errors Render.
func RenderError(r *web.Request, err error) *web.Response {
	status := web.StatusOf(err)
	body := map[string]any{"error": web.PublicMessage(r, err)}
	if invalid, ok := errors.AsType[*web.InputError](err); ok {
		issues := []Issue{}
		for _, field := range invalid.Fields {
			for _, message := range field.Messages {
				issues = append(issues, Issue{Path: field.Field, Message: message})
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
