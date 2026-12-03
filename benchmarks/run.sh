#!/usr/bin/env bash
# Measure every app in docker-compose.yml, one at a time, on this machine.
#
#   ./run.sh           each scenario, REPS times, DURATION each, for every app
#   ./run.sh check     each app answers each scenario without a failure; nothing kept
#
#   REPS=3 DURATION=30s VUS=50 APP_CPUS=2 PG_CPUS=1 ./run.sh
#
# Then `node report.mjs` turns results/latest into the table the docs publish.
#
# Needs Docker (with compose) and Node. k6 runs in a container.
set -euo pipefail
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1

MODE="${1:-measure}"
if [ "$MODE" = check ]; then
  REPS=1 DURATION=3s WARMUP=1s
  OUT=results/check
fi
REPS="${REPS:-3}"
VUS="${VUS:-50}"
DURATION="${DURATION:-30s}"
WARMUP="${WARMUP:-8s}"
SCENARIOS="${SCENARIOS:-show list write mixed}"
APPS="${APPS:-laravel laravel-auth nevela laravel-auth-octane nevela-octane nevela-go grit bun rust nextjs}"
ALL_APPS="laravel laravel-auth nevela laravel-auth-octane nevela-octane nevela-go grit bun rust nextjs"
OUT="${OUT:-results/latest}"
K6_IMAGE=grafana/k6:1.8.2
NETWORK=nevela-bench_default
# Postgres gets more than an app, so the app gives out first and the database is not a
# ceiling every app meets. On a 4-CPU machine (a GitHub runner) that leaves one for k6.
export APP_CPUS="${APP_CPUS:-1}" PG_CPUS="${PG_CPUS:-2}" FPM_WORKERS="${FPM_WORKERS:-8}"

seconds() { echo "${1%s}"; }
case "$DURATION$WARMUP" in *[!0-9s]* | *m*) echo "DURATION and WARMUP are in seconds: 30s" >&2; exit 2 ;; esac

database() { case "$1" in nevela-go) echo bench_nevela_go ;; nevela*) echo bench_nevela ;; grit) echo bench_grit ;; bun) echo bench_bun ;; rust) echo bench_rust ;; nextjs) echo bench_nextjs ;; *) echo bench_laravel ;; esac; }
# Grit, Bun, Rust and Next.js name their routes Grit's way: /api/v1/products?page_size=20.
prefix() { case "$1" in grit | bun | rust | nextjs) echo /api/v1 ;; *) echo /api ;; esac; }
page_param() { case "$1" in grit | bun | rust | nextjs) echo page_size ;; *) echo perPage ;; esac; }
health() { case "$1" in grit | bun | rust | nextjs) echo /api/health ;; *) echo /up ;; esac; }
measured() { case " $APPS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
psql_in() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U bench "$@"; }
# As the web server's user, so nothing it writes is out of reach of the app afterwards.
artisan() { local app="$1"; shift; docker compose exec -T -u www-data "$app" php artisan "$@"; }
stop_apps() { docker compose stop $ALL_APPS >/dev/null 2>&1 || true; }

# Up and answering. Asked from inside the network, as k6 asks.
start_app() {
  local app="$1" i
  stop_apps
  docker compose up -d "$app" >/dev/null 2>&1
  for i in $(seq 1 90); do
    docker run --rm --network "$NETWORK" curlimages/curl:8.22.0 -sf --max-time 3 "http://$app:8080$(health "$app")" >/dev/null 2>&1 && return 0
    sleep 1
  done
  echo "!! $app did not start" >&2
  docker compose logs --tail 40 "$app" >&2
  return 1
}

# Every run starts from the same 10,000 products: the write scenario adds rows for good,
# and a table that grew during one run makes the next one's count slower.
reset_products() {
  local db; db="$(database "$1")"
  psql_in -d "$db" -c "TRUNCATE products;" >/dev/null
  # And what each app writes as it goes, which grows as the products do: Nevela's sealed
  # activity log (its head back to the start), its security log and the bell; Grit's activity log.
  case "$1" in
    nevela-go) psql_in -d "$db" -c "TRUNCATE nevela_activity, nevela_activity_anchors, nevela_notifications; UPDATE nevela_activity_head SET seq = 0, hash = '', key_id = NULL, seal = NULL;" >/dev/null ;;
    nevela*) psql_in -d "$db" -c "TRUNCATE nevela_activity, nevela_activity_anchors, nevela_security_events, nevela_notifications; UPDATE nevela_activity_head SET seq = 0, hash = '', key_id = NULL, seal = NULL;" >/dev/null ;;
    grit) psql_in -d "$db" < seed/grit-reset.sql >/dev/null ;;
  esac
  psql_in -d "$db" < seed/products.sql >/dev/null
  [ "$(psql_in -d "$db" -tA -c 'SELECT count(*) FROM products;' | tr -d '[:space:]')" = 10000 ]
}

k6() { # app scenario duration run-name [summary file]
  # As this user, so the results it writes into the folder are this user's.
  docker run --rm --network "$NETWORK" --user "$(id -u):$(id -g)" -v "$PWD:/bench" -w /bench \
    -e BASE="http://$1:8080" -e SCENARIO="$2" -e VUS="$VUS" -e DURATION="$3" \
    -e TOKEN="$(cat "$OUT/token-$1" 2>/dev/null || true)" -e RUN="$4" -e SUMMARY="${5:-}" \
    -e PREFIX="$(prefix "$1")" -e PAGE_PARAM="$(page_param "$1")" \
    "$K6_IMAGE" run --quiet k6/bench.js || true
}

# ── Set up ──────────────────────────────────────────────────────────
[ -f seed/products.sql ] && [ -f seed/ids.json ] || node seed/make.mjs
rm -rf "$OUT" && mkdir -p "$OUT"

echo "── building"
# The two PHP-FPM images always: setting up the databases uses them. The Octane ones only
# when they are measured, so a run without them doesn't wait on (or fail with) their build.
octane=""
for app in laravel-auth-octane nevela-octane; do
  case " $APPS " in *" $app "*) octane="$octane $app" ;; esac
done
docker compose build laravel nevela $octane
if measured grit; then
  [ -d apps/grit-bench ] && [ -f apps/grit-seed ] || ./apps/grit.sh
  docker compose build grit
fi
if measured nevela-go; then docker compose build nevela-go; fi
if measured bun; then docker compose build bun; fi
if measured rust; then docker compose build rust; fi
if measured nextjs; then docker compose build nextjs; fi
docker compose up -d --wait postgres
for db in bench_laravel bench_nevela bench_nevela_go bench_grit bench_bun bench_rust bench_nextjs; do
  psql_in -d bench -c "DROP DATABASE IF EXISTS $db WITH (FORCE);" -c "CREATE DATABASE $db;" >/dev/null
done

echo "── migrating, and a token for the apps that sign in"
start_app laravel
artisan laravel migrate --force --no-ansi >/dev/null
artisan laravel bench:token | tr -d '\r\n' > "$OUT/token-laravel-auth"
start_app nevela
artisan nevela migrate --force --no-ansi >/dev/null
# The first account in a Nevela app is its administrator, as create-nevela makes it.
artisan nevela nevela:user --name=Bench --email=bench@example.com \
  --password="bench-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')" --no-interaction >/dev/null
artisan nevela bench:token | tr -d '\r\n' > "$OUT/token-nevela"
stop_apps
# Nevela on Go: its own migrations, and its first account, an administrator, with a token.
if measured nevela-go; then
  start_app nevela-go
  docker compose exec -T nevela-go app migrate --force >/dev/null
  docker compose exec -T nevela-go app bench:token | tr -d '\r\n' > "$OUT/token-nevela-go"
  stop_apps
fi
# Grit, Bun, Rust and Next.js: Grit's own migrations make all their tables, so they are one table, and
# Grit's seeder makes its administrator (admin@example.com), who signs in for a token.
SECRET=bench-only-not-a-secret-0123456789abcdef0123456789
if measured grit || measured bun || measured rust || measured nextjs; then
  grit_password="bench-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  for db in bench_grit bench_bun bench_rust bench_nextjs; do
    docker run --rm --network "$NETWORK" -v "$PWD/apps/grit-seed:/grit-seed:ro" \
      -e APP_ENV=production -e DB_PROVIDER=postgres -e DATABASE_URL="postgres://bench@postgres:5432/$db?sslmode=disable" \
      -e JWT_SECRET="$SECRET" -e SEED_ADMIN_PASSWORD="$grit_password" \
      -e STORAGE_DRIVER=local -e ALLOW_LOCAL_STORAGE_IN_PRODUCTION=true -e REDIS_URL= \
      -e SENTINEL_ENABLED=false -e PULSE_ENABLED=false -e STUDIO_ENABLED=false \
      -e SENTINEL_PASSWORD=bench-only-not-a-secret-sentinel-0123456789 \
      -e SENTINEL_SECRET_KEY=bench-only-not-a-secret-sentinel-key-0123456789abcdef \
      -e PULSE_PASSWORD=bench-only-not-a-secret-pulse-0123456789 \
      alpine:3.22 /grit-seed >/dev/null
  done
fi
if measured grit; then
  start_app grit
  docker run --rm --network "$NETWORK" curlimages/curl:8.22.0 -s -X POST "http://grit:8080/api/v1/auth/login" \
    -H 'Content-Type: application/json' -d "{\"email\":\"admin@example.com\",\"password\":\"$grit_password\"}" \
    | node apps/tokens.mjs grit > "$OUT/token-grit"
  stop_apps
fi
if measured bun; then node apps/tokens.mjs bun "$SECRET" > "$OUT/token-bun"; fi
# Rust and Next.js check the same kind of token as Bun, under the same secret.
if measured rust; then node apps/tokens.mjs bun "$SECRET" > "$OUT/token-rust"; fi
if measured nextjs; then node apps/tokens.mjs bun "$SECRET" > "$OUT/token-nextjs"; fi
# The Octane apps use the same databases, and so the same accounts.
cp "$OUT/token-laravel-auth" "$OUT/token-laravel-auth-octane"
cp "$OUT/token-nevela" "$OUT/token-nevela-octane"

# The same table on both sides, or the comparison is of the tables.
for db in bench_laravel bench_nevela; do
  docker compose exec -T postgres pg_dump -U bench --schema-only --no-owner --table=products "$db" \
    | grep -vE '^(--|SET |SELECT pg_catalog|[\](un)?restrict )' | grep -v '^$' > "$OUT/schema-$db.sql"
done
if ! diff -u "$OUT/schema-bench_laravel.sql" "$OUT/schema-bench_nevela.sql"; then
  echo "!! the products tables differ: fix the plain app's migration first" >&2
  exit 1
fi
if measured nevela-go; then
  docker compose exec -T postgres pg_dump -U bench --schema-only --no-owner --table=products bench_nevela_go \
    | grep -vE '^(--|SET |SELECT pg_catalog|[\](un)?restrict )' | grep -v '^$' > "$OUT/schema-bench_nevela_go.sql"
  diff -u "$OUT/schema-bench_laravel.sql" "$OUT/schema-bench_nevela_go.sql" || { echo "!! Nevela on Go's products table differs" >&2; exit 1; }
fi
# Grit's table is Grit's own. Bun's, Rust's and Next.js's come from the same migrations, so they have to be the same.
if measured grit || measured bun || measured rust || measured nextjs; then
  for db in bench_grit bench_bun bench_rust bench_nextjs; do
    docker compose exec -T postgres pg_dump -U bench --schema-only --no-owner --table=products "$db" \
      | grep -vE '^(--|SET |SELECT pg_catalog|[\](un)?restrict )' | grep -v '^$' > "$OUT/schema-$db.sql"
  done
  diff -u "$OUT/schema-bench_grit.sql" "$OUT/schema-bench_bun.sql" || { echo "!! Grit's and Bun's products tables differ" >&2; exit 1; }
  diff -u "$OUT/schema-bench_grit.sql" "$OUT/schema-bench_rust.sql" || { echo "!! Grit's and Rust's products tables differ" >&2; exit 1; }
  diff -u "$OUT/schema-bench_grit.sql" "$OUT/schema-bench_nextjs.sql" || { echo "!! Grit's and Next.js's products tables differ" >&2; exit 1; }
fi

{
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "commit: $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "machine: $(docker info --format '{{.NCPU}} CPUs, {{.MemTotal}} bytes, {{.OperatingSystem}}')"
  echo "cpu: $( (grep -m1 'model name' /proc/cpuinfo 2>/dev/null || echo unknown) | sed 's/.*: //')"
  echo "limits: app $APP_CPUS CPUs, postgres $PG_CPUS CPUs, $FPM_WORKERS PHP-FPM or Octane workers"
  echo "load: $VUS virtual users, $DURATION per run, $REPS runs per app and scenario"
  start_app nevela >/dev/null
  echo "php: $(docker compose exec -T nevela php -r 'echo PHP_VERSION;')"
  echo "laravel: $(artisan nevela --version --no-ansi | tr -d '\r')"
  if measured grit; then echo "grit: $(grit version 2>/dev/null | awk '{print $NF}'), $(sed -n 's/^go /go /p' apps/grit-bench/apps/api/go.mod | head -1)"; fi
  if measured nevela-go; then echo "nevela-go: go $(sed -n 's|^FROM golang:\([0-9.]*\).*|\1|p' apps/nevela-go/Dockerfile), laravel go $(sed -n 's|^.go.laravel.com \(v[0-9.]*\)$|\1|p' ../apps/api-go/go.mod)"; fi
  if measured bun; then echo "bun: $(sed -n 's|^FROM oven/bun:\([^ ]*\).*|\1|p' apps/bun/Dockerfile)"; fi
  if measured rust; then echo "rust: $(sed -n 's|^FROM rust:\([0-9.]*\).*|\1|p' apps/rust/Dockerfile), axum $(grep -A1 '^name = "axum"$' apps/rust/Cargo.lock | sed -n 's/^version = "\(.*\)"/\1/p')"; fi
  if measured nextjs; then echo "nextjs: $(node -p "const l=require('./apps/nextjs/package-lock.json').packages; 'next ' + l['node_modules/next'].version + ', prisma ' + l['node_modules/@prisma/client'].version")"; fi
  stop_apps
} > "$OUT/environment.txt"
cat "$OUT/environment.txt"

# ── Measure ─────────────────────────────────────────────────────────
# Interleaved: one run of each app in turn, then the next round, so a machine that
# slows down part way through slows everyone down rather than whoever was last.
failed=0
for scenario in $SCENARIOS; do
  echo "── $scenario"
  for rep in $(seq 1 "$REPS"); do
    for app in $APPS; do
      stop_apps
      reset_products "$app" || { echo "!! $app: the products did not reset" >&2; exit 1; }
      start_app "$app"
      k6 "$app" "$scenario" "$WARMUP" warmup >/dev/null   # warm-up: OPcache, the JIT, connections. Not kept.

      # CPU, sampled while the run is going, so it's known what gave out first.
      half=$(( $(seconds "$DURATION") / 2 ))
      ( sleep "$half"
        docker stats --no-stream --format '{{.Name}} {{.CPUPerc}}' | grep -E "nevela-bench-($app|postgres)-1 " ) \
        > "$OUT/$app-$scenario-$rep.cpu" 2>/dev/null &
      sampler=$!

      printf '   %-13s r%s  ' "$app" "$rep"
      k6 "$app" "$scenario" "$DURATION" "r$rep" "$OUT/$app-$scenario-$rep.json" | tail -1
      wait "$sampler" || true

      # Clean: no failed request, and none left unanswered (a run that overran its time). A
      # check asks only the first: its 3-second runs are too short for a slow machine's tail.
      problem=$(node -e '
        const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        const failed = s.metrics.failed_requests ? s.metrics.failed_requests.values.rate : 1;
        const overran = process.argv[3] !== "check" && s.state.testRunDurationMs > parseInt(process.argv[2], 10) * 1000 + 2000;
        console.log(failed > 0 ? `failed requests (${failed})` : overran ? "requests left unanswered" : "");
      ' "$OUT/$app-$scenario-$rep.json" "$DURATION" "$MODE" 2>/dev/null || echo "no results")
      if [ -n "$problem" ]; then
        echo "   !! $app $scenario: $problem" >&2
        docker compose logs --tail 20 "$app" >&2
        failed=1
      fi
    done
  done
done
stop_apps

if [ "$MODE" = check ]; then
  [ "$failed" = 0 ] && echo "check: every app answered every scenario" || { echo "check: FAILED" >&2; exit 1; }
else
  [ "$failed" = 0 ] || echo "!! some runs had failures; report.mjs marks them" >&2
  echo "done: $OUT. Now: node report.mjs"
fi
