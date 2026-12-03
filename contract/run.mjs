#!/usr/bin/env node
// Runs the contract tests against a backend on a database of its own, then asks the backend
// whether its activity log is still sealed.
//
//   node contract/run.mjs                    the PHP API (apps/api), on a new SQLite file
//   node contract/run.mjs --go               the Laravel Go prototype (apps/api-go), the same way
//   BASE_URL=http://host/api node contract/run.mjs --url
//                                            a backend already running; no setup, no seal check
//
// PHP is `php` on the PATH, or the PHP environment variable; Go is `go`, or GO. Nothing here
// changes either app's .env or database: the settings each needs are passed to its processes.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const tests = fs.readdirSync(path.join(here, 'tests')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(here, 'tests', f));
const say = (line) => console.log(`[contract] ${line}`);

function runTests(baseUrl) {
  say(`testing ${baseUrl}`);
  // One file at a time: they share one database, and the activity test reads what the others leave.
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...tests], { stdio: 'inherit', env: { ...process.env, BASE_URL: baseUrl }, timeout: 8 * 60 * 1000 });
  if (result.error) console.error(`[contract] the tests didn't finish: ${result.error.message}`);
  return result.status ?? 1;
}

function coverage() {
  // The routes both apps use, from scripts/parity.json, against those a test calls.
  const parity = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'parity.json'), 'utf8'));
  const routes = (Array.isArray(parity.routes) ? parity.routes : Object.entries(parity.routes)).map(([route]) => route);
  const source = tests.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const covered = routes.filter((route) => {
    const [method, uri] = route.split(' ');
    const pattern = uri.replace(/\{[^}]+\}/g, '[^\'"`/?]+').replace(/\//g, '\\/');
    return new RegExp(`'${method}',\\s*[\`'"]\\/${pattern}[\`'"?]`).test(source);
  });
  say(`${covered.length} of the ${routes.length} routes in scripts/parity.json have a test; the generated resource routes are tested through products`);
}

if (process.argv.includes('--url')) {
  if (!process.env.BASE_URL) {
    console.error('[contract] --url needs BASE_URL, such as http://127.0.0.1:8000/api');
    process.exit(2);
  }
  const status = runTests(process.env.BASE_URL);
  coverage();
  process.exit(status);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nevela-contract-'));
const database = path.join(work, 'contract.sqlite');
fs.writeFileSync(database, '');

/** A command that must succeed, with its output; its output shows when it doesn't. */
function must(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 3 * 60 * 1000, ...options });
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    throw new Error(`${path.basename(command)} ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : ''}`);
  }
  return result.stdout;
}

/** The seal as Chain::verify() reports it, from a line "SEAL {...}" in a command's output. */
const sealFrom = (out) => JSON.parse(out.slice(out.lastIndexOf('SEAL ') + 5).trim().split('\n')[0]);

// Each backend: how it is set up, how it is served on a port, and how its seal is read.
const backends = {
  php() {
    const php = process.env.PHP || 'php';
    const api = path.join(root, 'apps', 'api');
    const env = {
      ...process.env,
      APP_ENV: 'local',
      APP_DEBUG: 'false',
      DB_CONNECTION: 'sqlite',
      DB_DATABASE: database,
      // One cache for every request, in the same database: the rate limits count across requests.
      CACHE_STORE: 'database',
      QUEUE_CONNECTION: 'sync',
      MAIL_MAILER: 'array',
      LOG_CHANNEL: 'stderr',
      LOG_LEVEL: 'warning',
      BCRYPT_ROUNDS: '4',
    };
    const artisan = (...args) => must(php, ['artisan', ...args], { cwd: api, env });
    return {
      setup() {
        artisan('migrate', '--force', '--no-interaction');
        artisan('db:seed', '--class=ContractSeeder', '--force', '--no-interaction');
      },
      // From public/, as `artisan serve` runs it: the router finds index.php in the folder it starts in.
      serve: (port) => [php, ['-S', `127.0.0.1:${port}`, path.join(api, 'vendor', 'laravel', 'framework', 'src', 'Illuminate', 'Foundation', 'resources', 'server.php')], { cwd: path.join(api, 'public'), env }],
      // The seal, checked the way deploy:check checks it, after everything the tests wrote.
      seal: () => sealFrom(artisan('tinker', '--execute', 'echo "SEAL ".json_encode(\\Nevela\\Laravel\\Activity\\Chain::verify());')),
    };
  },
  go() {
    const go = process.env.GO || 'go';
    const api = path.join(root, 'apps', 'api-go');
    const binary = path.join(work, process.platform === 'win32' ? 'api.exe' : 'api');
    const env = {
      ...process.env,
      APP_ENV: 'local',
      APP_DEBUG: 'false',
      // A key of its own: the activity log is sealed with it.
      APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
      DATABASE_URL: `sqlite:${database}`,
      // One process answers every request, so its own memory holds the rate limits.
      CACHE_STORE: 'memory',
      QUEUE_CONNECTION: 'sync',
      MAIL_MAILER: 'log',
      LOG_LEVEL: 'warning',
      BCRYPT_ROUNDS: '4',
      OTEL_SDK_DISABLED: 'true',
      CONTRACT_FIXTURE: path.join(here, 'fixture.json'),
    };
    const app = (...args) => must(binary, args, { cwd: api, env });
    return {
      setup() {
        say(`building ${path.relative(root, api)}`);
        must(go, ['build', '-o', binary, '.'], { cwd: api, timeout: 10 * 60 * 1000 });
        app('migrate', '--force');
        app('db:seed', 'contract', '--force');
      },
      serve: (port) => [binary, ['serve'], { cwd: api, env: { ...env, SERVER_HOST: '127.0.0.1', SERVER_PORT: String(port) } }],
      seal: () => sealFrom(app('nevela:seal')),
    };
  },
};
const backend = process.argv.includes('--go') ? backends.go() : backends.php();

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  }).on('error', reject);
});

let server;
let serverLog;
let status = 1;

/** The end of the server's log, where a crash or an error would show. */
function showServerLog() {
  if (!serverLog || !fs.existsSync(serverLog)) return;
  const lines = fs.readFileSync(serverLog, 'utf8').trimEnd().split(/\r?\n/);
  console.error(`[contract] the last lines of the server's log:\n${lines.slice(-30).join('\n')}`);
}

try {
  say(`database ${database}`);
  backend.setup();

  const port = await freePort();
  // The server's log goes to a file, never a pipe: this process waits on the tests without
  // reading a pipe, and a server stops dead once one fills (on Linux, after a few hundred requests).
  serverLog = path.join(work, 'server.log');
  const logFile = fs.openSync(serverLog, 'w');
  const [command, args, options] = backend.serve(port);
  server = spawn(command, args, { ...options, stdio: ['ignore', logFile, logFile] });
  fs.closeSync(logFile);
  const baseUrl = `http://127.0.0.1:${port}/api`;

  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    try {
      up = (await fetch(`${baseUrl}/auth/config`)).ok;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!up) throw new Error(`the API didn't start on ${baseUrl}`);

  status = runTests(baseUrl);
  if (status !== 0) showServerLog();

  const seal = backend.seal();
  // Sealed, and with the tests' own entries in it: an empty chain would pass and prove nothing.
  if (seal.ok && seal.started && seal.checked > 0 && seal.unverifiable === 0) say(`activity log sealed: ${seal.checked} entries checked. ${seal.message}`);
  else {
    console.error(`[contract] the activity log isn't sealed as it should be: ${JSON.stringify(seal)}`);
    status = 1;
  }
  coverage();
} catch (error) {
  console.error(`[contract] ${error.message}`);
  showServerLog();
  status = 1;
} finally {
  server?.kill();
  // A server on Windows lets go of its files a moment after it is stopped.
  await new Promise((resolve) => setTimeout(resolve, 300));
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(status);
