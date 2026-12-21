// Package nevela is what apps/api gets from packages/laravel, as far as the prototype goes:
// tokens that rotate, roles, the sealed activity log, and answers in Nevela's shapes.
package nevela

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"go.laravel.com/web"
)

// Stored is how a time is kept: UTC, to the second, as text.
const Stored = "2006-01-02 15:04:05"

// Now is the current time to the second, in UTC: what is stored is what is sent back.
func Now() time.Time { return time.Now().UTC().Truncate(time.Second) }

// Store writes a time the way it is kept.
func Store(t time.Time) string { return t.UTC().Format(Stored) }

// Parse reads a kept time back. A value that isn't one is the zero time.
func Parse(value string) time.Time {
	t, err := time.ParseInLocation(Stored, value, time.UTC)
	if err != nil {
		return time.Time{}
	}

	return t
}

// JSONTime is a kept time as Laravel's toJSON() writes it: "2026-12-03T10:15:00.000000Z".
func JSONTime(value string) *string {
	t := Parse(value)
	if t.IsZero() {
		return nil
	}
	text := t.Format("2006-01-02T15:04:05.000000Z")

	return &text
}

// ISO is a kept time as Carbon's toIso8601String() writes it: "2026-12-03T10:15:00+00:00".
func ISO(value string) string { return Parse(value).Format("2006-01-02T15:04:05-07:00") }

// NewID is an ordered UUID (version 7), as Laravel's HasUuids gives.
func NewID() string { return uuid.Must(uuid.NewV7()).String() }

// IsUUID says whether a path segment could be an id at all.
func IsUUID(value string) bool {
	_, err := uuid.Parse(value)

	return err == nil && len(value) == 36
}

// Random is a secret of n letters and digits, as Str::random gives.
func Random(n int) string {
	const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
	out := make([]byte, n)
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	for i, b := range buf {
		out[i] = letters[int(b)%len(letters)]
	}

	return string(out)
}

// SHA256 is a token's hash as it is kept: hex, as PHP's hash('sha256', ...).
func SHA256(value string) string {
	sum := sha256.Sum256([]byte(value))

	return hex.EncodeToString(sum[:])
}

// Problem is an answer with nothing but what went wrong: {"error": "..."}.
func Problem(status int, message string) *web.Response {
	return web.JSON(map[string]any{"error": message}).WithStatus(status)
}

// Refused is a 401 with a code the client acts on, such as SESSION_REPLAYED.
func Refused(code, message string) *web.Response {
	return web.JSON(map[string]any{"error": message, "code": code}).WithStatus(http.StatusUnauthorized)
}

// Issue is one field's problem in a 422.
type Issue struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

// Invalid is a 422 listing every problem at once, as apps/api answers one.
func Invalid(issues []Issue) *web.Response {
	message := issues[0].Message
	if len(issues) > 1 {
		message += fmt.Sprintf(" (and %d more %s)", len(issues)-1, map[bool]string{true: "error", false: "errors"}[len(issues) == 2])
	}

	return web.JSON(map[string]any{"error": message, "issues": issues}).WithStatus(http.StatusUnprocessableEntity)
}

// Words is a field's name in a message: "categoryId" is "category id", as Laravel says it.
func Words(field string) string {
	var out strings.Builder
	for i, r := range field {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				out.WriteByte(' ')
			}
			r += 'a' - 'A'
		}
		out.WriteRune(r)
	}

	return out.String()
}
