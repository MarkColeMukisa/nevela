# API contract tests

These tests call Nevela's API over HTTP, the way the web and phone apps do. They import nothing from PHP, so the same tests can check any backend that serves the same API. That includes the Laravel Rust experiment.

```sh
pnpm test:contract                                 # the PHP API in apps/api
node contract/run.mjs --go                         # the Laravel Go prototype in apps/api-go
BASE_URL=http://127.0.0.1:8000/api node contract/run.mjs --url
                                                   # a backend that is already running
```

For PHP, `run.mjs` needs `composer install` in `apps/api` and an `APP_KEY` in its `.env`. Set `PHP` when `php` isn't on your PATH. For Go, it needs Go 1.27 or later; set `GO` when `go` isn't on your PATH. It changes neither app's `.env` nor its database.

## What `run.mjs` does
1. Makes a new SQLite database in a temporary folder.
2. Migrates it, then adds the people in `fixture.json`: with `ContractSeeder` for PHP, or the `contract` seeder for Go. Go is built first, and given an `APP_KEY` of its own.
3. Starts the backend on a free port: PHP's built-in server, or the Go app's `serve`.
4. Runs `tests/*.test.mjs` one file at a time.
5. Checks the activity log's seal: `Chain::verify()` for PHP, `nevela:seal` for Go. The check fails unless the tests' own entries were checked.
6. Says how many routes in `scripts/parity.json` have a test.

With `--url`, it only runs the tests. Another backend checks its seal with its own command.

## What is covered

| File | What it checks |
|---|---|
| `auth.test.mjs` | Signing in, wrong passwords, `auth/me`, refresh tokens swapped and reused, signing out, the sign-in limit |
| `products.test.mjs` | One generated resource: create, read, list, change, delete to the trash and restore, and its validation |
| `access.test.mjs` | Signed out gets 401, no permission gets 403, each editor permission allows its action |
| `activity.test.mjs` | Changes logged by whom, newest first, and repeated changes merged into one entry with a count |

## Rules for new tests
- **Only HTTP.** No factories, fakes or `Sanctum::actingAs`. Anything a test needs comes from the API or from `fixture.json`.
- **Never count totals.** Each test makes its own records with `unique()` and checks those.
- **Use your own person where it matters.** Sign-ins are limited to 10 a minute for each email and address. The activity log merges one person's changes made close together, so a test that reads the log signs in as someone no other test uses.
- **Assert shapes, not values.** Ids and times change with each run.
