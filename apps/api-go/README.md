# Nevela API on Laravel Go (experiment)

A prototype of Nevela's API written with [Laravel Go](https://laravel.com/go/docs/installation) (beta, `go.laravel.com` v0.1.0). It answers the same HTTP API as `apps/api` for the parts below, and it passes the same contract tests (`contract/`). The Next.js app works with it when `NEVELA_API_URL` points at it.

This is draft PR #170's experiment. It is not part of any release, and `create-nevela` doesn't copy it.

## What it has
| Part | As in `apps/api` |
|---|---|
| Signing in | `POST auth/token`, with the same limits: 10 wrong passwords a minute for one email from one address, 300 attempts a minute from one address |
| Tokens | 15-minute access tokens, and refresh tokens swapped on each use. One sent again within 60 seconds of being swapped gets an access token only; one sent again later ends the sign-in (`SESSION_REPLAYED`) |
| Roles | ADMIN, EDITOR and USER with the same grants, and `auth/me`'s permissions worked out the same way |
| Products and categories | Product's rules from `ProductRequest`, the list's search, sorting and pages, and the trash |
| Activity log | Each change is logged and sealed, and changes close together are joined into one entry with a count. The seal is computed as `Chain.php` computes it, so PHP's `Chain::verify()` accepts a log this app wrote with the same `APP_KEY` |

Everything else in `scripts/parity.json` (85 of 92 routes) isn't here yet. That includes uploads, passkeys, two-step sign-in, notifications, history and the generator. Laravel Go has no API tokens and no trash of its own, so both are written here in `nevela/`.

## Where it still differs from `apps/api`
- **The activity log is written before the answer is sent.** PHP writes it after, so a change answers sooner and a log that fails to write doesn't fail the change. A race between the two must allow for this, because the log and the bell are most of the gap between Nevela's writes and plain Laravel's (see the benchmarks page).
- **The seal check holds one key.** It has no `APP_PREVIOUS_KEYS`. After `APP_KEY` is rotated, it reports the log broken where PHP reports the older entries as ones it can't check.
- **No uploads.** `image` and `gallery` take only null.

## Running it
Laravel Go needs Go 1.27 or later.

```sh
node contract/run.mjs --go      # build, migrate, seed, serve, test, check the seal
```

By hand:

```sh
cd apps/api-go
go build -o api .
export APP_KEY=base64:$(head -c 32 /dev/urandom | base64) DATABASE_URL=sqlite:storage/api.sqlite CACHE_STORE=memory
mkdir -p storage
./api migrate --force
./api db:seed contract --force   # the people in contract/fixture.json
./api serve                      # http://127.0.0.1:8000/api
./api nevela:seal                # SEAL {"ok":true,...}
```

Then run the Next.js app with `NEVELA_API_URL=http://127.0.0.1:8000/api`.

## Where things are
| Folder | What |
|---|---|
| `routes/api.go` | The routes |
| `handlers/` | Signing in, products, categories, the trash and the activity log |
| `nevela/` | What `packages/laravel` provides for PHP: sessions and tokens, roles, field rules, the sealed log |
| `database/migrations/` | The tables, named as `apps/api` names them |
| `commands/` | `nevela:seal` |
