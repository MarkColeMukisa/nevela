package nevela

import (
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/web"
)

// Shield is what every API request passes first, as in packages/laravel: a path that is a
// scanner's probe (.env, .git, wp-admin) is a 404, and an address on the block list is
// refused. Recording strikes and blocking scanners automatically aren't in the prototype:
// only the checks every request pays for are.
type Shield struct{}

// probes are ScannerShield::PROBES, on the path without its leading slash.
var probes = []*regexp.Regexp{
	regexp.MustCompile(`(?i)(^|/)\.env(\.|$)`),
	regexp.MustCompile(`(?i)(^|/)[^/]*\.env$`),
	regexp.MustCompile(`(?i)(^|/)\.git(/|$)`),
	regexp.MustCompile(`(?i)(^|/)\.(aws|ssh|svn|hg|DS_Store|htpasswd)(/|$)`),
	regexp.MustCompile(`(?i)(^|/)wp-(admin|login|content|includes|config)`),
	regexp.MustCompile(`(?i)(^|/)xmlrpc\.php$`),
	regexp.MustCompile(`(?i)(^|/)(phpmyadmin|pma|myadmin|adminer)(\.php)?(/|$)`),
	regexp.MustCompile(`(?i)(^|/)vendor/phpunit/`),
	regexp.MustCompile(`(?i)(^|/)cgi-bin/`),
	regexp.MustCompile(`(?i)(^|/)(config|configuration|settings)\.(php|inc|bak|old)$`),
	regexp.MustCompile(`(?i)\.(sql|bak|swp)$`),
}

func (Shield) Handle(r *web.Request, next web.Next) *web.Response {
	path := strings.TrimPrefix(r.URL.Path, "/")
	for _, probe := range probes {
		if probe.MatchString(path) {
			return Problem(http.StatusNotFound, "Not found.")
		}
	}
	key := AddressKey(r.IP())
	if key != "" && !exempt(key) {
		blocked, err := isBlocked(r, key)
		if err != nil {
			return web.Fail(err)
		}
		if blocked {
			return web.JSON(map[string]any{"error": "Requests from your address are blocked. If that is a mistake, ask the people who run this app.", "code": "ADDRESS_BLOCKED"}).WithStatus(http.StatusForbidden)
		}
	}

	return next(r)
}

// AddressKey is an address as it is counted: IPv4 as it is, IPv6 by its /64.
func AddressKey(ip string) string {
	parsed := net.ParseIP(strings.TrimSpace(ip))
	if parsed == nil {
		return ""
	}
	if v4 := parsed.To4(); v4 != nil {
		return v4.String()
	}

	return (&net.IPNet{IP: parsed.Mask(net.CIDRMask(64, 128)), Mask: net.CIDRMask(64, 128)}).String()
}

func exempt(key string) bool {
	return key == "127.0.0.1" || key == "::1/64" || key == "::/64"
}

// What the block list said about an address, for a minute, as Addresses::blocked caches it.
var blockCache sync.Map

type blockAnswer struct {
	blocked bool
	until   time.Time // the block's end, or zero for none
	asked   time.Time
}

func isBlocked(r *web.Request, key string) (bool, error) {
	now := time.Now()
	if cached, ok := blockCache.Load(key); ok {
		answer := cached.(blockAnswer)
		if now.Sub(answer.asked) < time.Minute {
			return answer.blocked && (answer.until.IsZero() || answer.until.After(now)), nil
		}
	}
	type block struct{ ExpiresAt *string }
	rows, err := db.Select[block](r, `select expires_at from nevela_blocked_addresses where address = ? and (expires_at is null or expires_at > ?) order by blocked_at desc limit 1`, key, Store(Now()))
	if err != nil {
		return false, err
	}
	answer := blockAnswer{blocked: len(rows) > 0, asked: now}
	if answer.blocked && rows[0].ExpiresAt != nil {
		answer.until = Parse(*rows[0].ExpiresAt)
	}
	blockCache.Store(key, answer)

	return answer.blocked, nil
}
