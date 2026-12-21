// Package handlers answers the routes in routes/api.go, as apps/api's controllers do.
package handlers

import (
	"errors"
	"net/http"
	"strings"
	"sync"

	"go.laravel.com/hash"
	"go.laravel.com/rate"
	"go.laravel.com/web"

	"app/nevela"
)

// body is the request's JSON object, or an empty one.
func body(r *web.Request) map[string]any {
	values, err := r.JSON[map[string]any]()
	if err != nil || values == nil {
		return map[string]any{}
	}

	return values
}

// Config is GET auth/config: the ways to sign in. The prototype has passwords alone.
func Config(r *web.Request) *web.Response {
	return web.JSON(map[string]any{
		"registration": false,
		"magicLink":    false,
		"emailCode":    false,
		"passkeys":     false,
		"social":       []string{},
		"proxySecret":  "none",
	})
}

// A hash to check a password against when there is no account, so an unknown email takes
// as long to refuse as a wrong password. Made once, at this app's cost setting.
var (
	nobodyOnce sync.Once
	nobody     string
)

// SignIn is POST auth/token: an email and password for a session's first pair of tokens.
// Wrong guesses are limited to 10 a minute for an email from one address, and every
// attempt to 300 a minute from one address.
func SignIn(r *web.Request) *web.Response {
	form := &nevela.Form{Body: body(r)}
	email, _ := form.String("email", true, 255)
	password, _ := form.String("password", true, 0)
	if len(form.Issues) > 0 {
		return nevela.Invalid(form.Issues)
	}

	if _, err := rate.Attempt(r, "sign-in-ip:"+r.IP(), rate.PerMinute(300)); err != nil {
		return web.Fail(err)
	}
	key := "sign-in:" + strings.ToLower(*email) + "|" + r.IP()
	if _, err := rate.Check(r, key, rate.PerMinute(10)); err != nil {
		return web.Fail(err)
	}

	user, err := nevela.FindUserByEmail(r, *email)
	if err != nil {
		return web.Fail(err)
	}
	nobodyOnce.Do(func() { nobody, _ = hash.Make(r, nevela.Random(32)) })
	stored := nobody
	if user != nil {
		stored = user.Password
	}
	right := hash.Check(*password, stored)
	if user == nil || !right || !user.Active {
		if err := rate.Hit(r, key, rate.PerMinute(10)); err != nil {
			return web.Fail(err)
		}

		return nevela.Refused("INVALID_EMAIL_OR_PASSWORD", "That email and password don't match.")
	}
	if err := rate.Clear(r, key); err != nil {
		return web.Fail(err)
	}

	name := r.UserAgent()
	if name == "" {
		name = "API"
	}
	pair, err := nevela.Start(r, user, name)
	if err != nil {
		return web.Fail(err)
	}
	described, err := nevela.Describe(r, user)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]any{
		"token":            pair.Token,
		"expiresAt":        pair.ExpiresAt,
		"refreshToken":     pair.RefreshToken,
		"refreshExpiresAt": pair.RefreshExpiresAt,
		"user":             described,
	}).WithStatus(http.StatusCreated)
}

// Me is GET auth/me: who is signed in, and which of their devices is asking.
func Me(r *web.Request) *web.Response {
	user, session := nevela.Current(r)
	described, err := nevela.Describe(r, user)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]any{"user": described, "session": map[string]any{"id": session}})
}

// Refresh is POST auth/refresh: a new pair, the refresh token sent given up for good.
func Refresh(r *web.Request) *web.Response {
	refresh, ok := body(r)["refreshToken"].(string)
	if !ok || refresh == "" || len(refresh) > 255 {
		return nevela.RefusedFor("SESSION_REVOKED")
	}
	pair, err := nevela.Refresh(r, refresh)
	if ended, ok := errors.AsType[*nevela.Ended](err); ok {
		return nevela.RefusedFor(ended.Code)
	}
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(pair)
}

// SignOut is DELETE auth/token: this device's session ends, with every token it has.
func SignOut(r *web.Request) *web.Response {
	_, session := nevela.Current(r)
	if err := nevela.Revoke(r, session); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
