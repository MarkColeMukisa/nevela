package nevela

import (
	"context"
	"crypto/subtle"
	"net/http"
	"strings"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/web"
)

// Sign-ins that end, as packages/laravel's Auth\Sessions: a short access token, and a
// refresh token swapped for a new one each time it is used. A refresh token that comes back
// after it was swapped is a copy, and the sign-in ends for whoever holds it.
const (
	AccessMinutes   = 15
	IdleMinutes     = 60 * 24 * 7
	AbsoluteMinutes = 60 * 24 * 30
	// A refresh token sent again this soon after it was swapped is a second request that set
	// out with it at the same moment, not a copy.
	ReuseSeconds = 60
)

// Session is one signed-in device.
type Session struct {
	ID                string
	UserID            string
	TokenHash         string
	PreviousTokenHash *string
	RotatedAt         *string
	Name              string
	CreatedAt         string
	LastSeenAt        string
	ExpiresAt         *string
	RevokedAt         *string
}

// Pair is what signing in or refreshing answers with.
type Pair struct {
	Token            string  `json:"token"`
	ExpiresAt        string  `json:"expiresAt"`
	RefreshToken     *string `json:"refreshToken"`
	RefreshExpiresAt *string `json:"refreshExpiresAt"`
	session          string
}

// Ended is why a sign-in can't carry on: SESSION_REVOKED, SESSION_REPLAYED and so on.
type Ended struct{ Code string }

func (e *Ended) Error() string { return e.Code }

var endedMessages = map[string]string{
	"SESSION_IDLE":     "You were signed out after a while away. Sign in again to carry on.",
	"SESSION_EXPIRED":  "Your sign-in reached its time limit. Sign in again to carry on.",
	"SESSION_REPLAYED": "For your safety you were signed out: this sign-in was used from somewhere else. Sign in again.",
	"SESSION_REVOKED":  "You were signed out. Sign in again to carry on.",
}

// RefusedFor is the 401 for a sign-in that ended.
func RefusedFor(code string) *web.Response { return Refused(code, endedMessages[code]) }

const sessionColumns = `id, user_id, token_hash, previous_token_hash, rotated_at, name, created_at, last_seen_at, expires_at, revoked_at`

func findSession(ctx context.Context, where string, arg any) (*Session, error) {
	rows, err := db.Select[Session](ctx, `select `+sessionColumns+` from nevela_sessions where `+where, arg)
	if err != nil || len(rows) == 0 {
		return nil, err
	}

	return &rows[0], nil
}

// Start signs a user in on a device: a session, its first access token and its refresh token.
func Start(ctx context.Context, user *User, name string) (*Pair, error) {
	refresh := Random(64)
	now := Now()
	expires := Store(now.Add(AbsoluteMinutes * time.Minute))
	session := &Session{ID: NewID(), UserID: user.ID, TokenHash: SHA256(refresh), Name: name, CreatedAt: Store(now), LastSeenAt: Store(now), ExpiresAt: &expires}
	if _, err := db.Exec(ctx, `insert into nevela_sessions (id, user_id, token_hash, name, created_at, last_seen_at, expires_at) values (?, ?, ?, ?, ?, ?, ?)`,
		session.ID, session.UserID, session.TokenHash, session.Name, session.CreatedAt, session.LastSeenAt, expires); err != nil {
		return nil, err
	}

	return issue(ctx, session, &refresh)
}

// Refresh swaps a refresh token for a new pair. The token is no use again afterwards.
func Refresh(ctx context.Context, refresh string) (*Pair, error) {
	hash := SHA256(refresh)
	session, err := findSession(ctx, `token_hash = ?`, hash)
	if err != nil {
		return nil, err
	}
	if session == nil {
		return presentedAgain(ctx, hash)
	}
	if why := ended(session); why != "" {
		return nil, &Ended{why}
	}
	if err := owner(ctx, session); err != nil {
		return nil, err
	}

	next := Random(64)
	now := Store(Now())
	// Only if the token is still the current one: of two requests that set out with it at
	// the same moment, one swaps it, and the other is presented again.
	result, err := db.Exec(ctx, `update nevela_sessions set token_hash = ?, previous_token_hash = ?, rotated_at = ?, last_seen_at = ? where id = ? and token_hash = ?`,
		SHA256(next), hash, now, now, session.ID, hash)
	if err != nil {
		return nil, err
	}
	if swapped, _ := result.RowsAffected(); swapped == 0 {
		return presentedAgain(ctx, hash)
	}
	if _, err := db.Exec(ctx, `insert into nevela_spent_refresh_tokens (token_hash, session_id, spent_at) values (?, ?, ?) on conflict do nothing`, hash, session.ID, now); err != nil {
		return nil, err
	}
	session.LastSeenAt = now

	return issue(ctx, session, &next)
}

// presentedAgain handles a refresh token that isn't the current one: the one just replaced,
// moments ago, gets an access token and no refresh token; any other is a copy, and the
// sign-in ends for everyone holding it.
func presentedAgain(ctx context.Context, hash string) (*Pair, error) {
	session, err := findSession(ctx, `previous_token_hash = ?`, hash)
	if err != nil {
		return nil, err
	}
	justReplaced := session != nil
	if session == nil {
		type spent struct{ SessionID string }
		rows, err := db.Select[spent](ctx, `select session_id from nevela_spent_refresh_tokens where token_hash = ?`, hash)
		if err != nil {
			return nil, err
		}
		if len(rows) > 0 {
			if session, err = findSession(ctx, `id = ?`, rows[0].SessionID); err != nil {
				return nil, err
			}
		}
	}
	if session == nil {
		return nil, &Ended{"SESSION_REVOKED"}
	}
	if why := ended(session); why != "" {
		return nil, &Ended{why}
	}
	// Against the time to the instant, not to the second, as PHP's now() is: with no grace at
	// all, a token sent again within the same second is still a copy.
	if justReplaced && session.RotatedAt != nil && !Parse(*session.RotatedAt).Add(ReuseSeconds*time.Second).Before(time.Now()) {
		if err := owner(ctx, session); err != nil {
			return nil, err
		}

		return issue(ctx, session, nil)
	}
	if err := Revoke(ctx, session.ID); err != nil {
		return nil, err
	}

	return nil, &Ended{"SESSION_REPLAYED"}
}

// issue makes an access token for a session: AccessMinutes long, never past the session's end.
func issue(ctx context.Context, session *Session, refresh *string) (*Pair, error) {
	now := Now()
	expires := now.Add(AccessMinutes * time.Minute)
	end := endsAt(session)
	if !end.IsZero() && end.Before(expires) {
		expires = end
	}
	id := NewID()
	secret := Random(40)
	if _, err := db.Exec(ctx, `insert into nevela_access_tokens (id, session_id, token_hash, expires_at, created_at) values (?, ?, ?, ?, ?)`,
		id, session.ID, SHA256(secret), Store(expires), Store(now)); err != nil {
		return nil, err
	}
	pair := &Pair{Token: id + "|" + secret, ExpiresAt: *JSONTime(Store(expires)), RefreshToken: refresh, session: session.ID}
	if !end.IsZero() {
		pair.RefreshExpiresAt = JSONTime(Store(end))
	}

	return pair, nil
}

// endsAt is when a session ends if it isn't used again: idle, or its absolute end.
func endsAt(session *Session) time.Time {
	end := Parse(session.LastSeenAt).Add(IdleMinutes * time.Minute)
	if session.ExpiresAt != nil {
		if absolute := Parse(*session.ExpiresAt); absolute.Before(end) {
			end = absolute
		}
	}

	return end
}

// ended is why a session can't be used any more, or "" while it can.
func ended(session *Session) string {
	now := Now()
	switch {
	case session.RevokedAt != nil:
		return "SESSION_REVOKED"
	case session.ExpiresAt != nil && Parse(*session.ExpiresAt).Before(now):
		return "SESSION_EXPIRED"
	case Parse(session.LastSeenAt).Add(IdleMinutes * time.Minute).Before(now):
		return "SESSION_IDLE"
	}

	return ""
}

// owner checks that the session's user may still be signed in. If not, the session ends.
func owner(ctx context.Context, session *Session) error {
	user, err := FindUser(ctx, session.UserID)
	if err != nil {
		return err
	}
	if user == nil || !user.Active {
		if err := Revoke(ctx, session.ID); err != nil {
			return err
		}

		return &Ended{"SESSION_REVOKED"}
	}

	return nil
}

// Revoke ends a session: it can't be refreshed, and its access tokens stop working at once.
func Revoke(ctx context.Context, id string) error {
	if _, err := db.Exec(ctx, `update nevela_sessions set revoked_at = ? where id = ? and revoked_at is null`, Store(Now()), id); err != nil {
		return err
	}
	_, err := db.Exec(ctx, `delete from nevela_access_tokens where session_id = ?`, id)

	return err
}

// SessionOf is the id of the session a pair belongs to.
func (p *Pair) SessionOf() string { return p.session }

type signedIn struct {
	user    *User
	session string
}

type signedInKey struct{}

// Bearer is the middleware every signed-in route has: a live access token, or a 401.
type Bearer struct{}

type accessToken struct {
	SessionID string
	TokenHash string
	ExpiresAt string
}

func (Bearer) Handle(r *web.Request, next web.Next) *web.Response {
	id, secret, ok := strings.Cut(r.BearerToken(), "|")
	if !ok || !IsUUID(id) {
		return unauthenticated()
	}
	tokens, err := db.Select[accessToken](r, `select session_id, token_hash, expires_at from nevela_access_tokens where id = ?`, id)
	if err != nil {
		return web.Fail(err)
	}
	if len(tokens) == 0 || subtle.ConstantTimeCompare([]byte(tokens[0].TokenHash), []byte(SHA256(secret))) != 1 || !Parse(tokens[0].ExpiresAt).After(Now()) {
		return unauthenticated()
	}
	session, err := findSession(r, `id = ?`, tokens[0].SessionID)
	if err != nil {
		return web.Fail(err)
	}
	if session == nil || ended(session) != "" {
		return unauthenticated()
	}
	user, err := FindUser(r, session.UserID)
	if err != nil {
		return web.Fail(err)
	}
	if user == nil || !user.Active {
		return unauthenticated()
	}

	return next(r.WithContext(context.WithValue(r.Context(), signedInKey{}, &signedIn{user: user, session: session.ID})))
}

func unauthenticated() *web.Response {
	return Problem(http.StatusUnauthorized, "Unauthenticated.")
}

// Current is the signed-in user and their session, on a route behind Bearer.
func Current(ctx context.Context) (*User, string) {
	found, _ := ctx.Value(signedInKey{}).(*signedIn)
	if found == nil {
		return nil, ""
	}

	return found.user, found.session
}

// Can says whether the signed-in user holds a permission.
func Can(ctx context.Context, permission string) (bool, error) {
	user, _ := Current(ctx)
	if user == nil {
		return false, nil
	}
	_, grants, err := RolesOf(ctx, user)

	return Granted(grants, permission), err
}
