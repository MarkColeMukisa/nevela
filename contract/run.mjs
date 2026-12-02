#!/usr/bin/env node
// Runs the contract tests against a backend on a database of its own, then asks the backend
// whether its activity log is still sealed.
//
//   node contract/run.mjs                    the PHP API (apps/api), on a new SQLite file
//   BASE_URL=http://host/api node contract/run.mjs --url
//                                            a backend already running; no setup, no seal check
//
// PHP is `php` on the PATH, or the PHP environment variable. Nothing here changes apps/api/.env
// or its database: the settings it needs are passed to each process.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const api = path.join(root, 'apps', 'api');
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

const php = process.env.PHP || 'php';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nevela-contract-'));
const database = path.join(work, 'contract.sqlite');
fs.writeFileSync(database, '');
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

function artisan(...args) {
  const result = spawnSync(php, ['artisan', ...args], { cwd: api, env, encoding: 'utf8', timeout: 3 * 60 * 1000 });
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    throw new Error(`php artisan ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : ''}`);
  }
  return result.stdout;
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  }).on('error', reject);
});

let server;
let serverLog;
let status = 1;

/** The end of the PHP server's log, where a crash or a PHP error would show. */
function showServerLog() {
  if (!serverLog || !fs.existsSync(serverLog)) return;
  const lines = fs.readFileSync(serverLog, 'utf8').trimEnd().split(/\r?\n/);
  console.error(`[contract] the last lines of the server's log:\n${lines.slice(-30).join('\n')}`);
}

try {
  say(`database ${database}`);
  artisan('migrate', '--force', '--no-interaction');
  artisan('db:seed', '--class=ContractSeeder', '--force', '--no-interaction');

  const port = await freePort();
  const router = path.join(api, 'vendor', 'laravel', 'framework', 'src', 'Illuminate', 'Foundation', 'resources', 'server.php');
  // From public/, as `artisan serve` runs it: the router finds index.php in the folder it starts in.
  // Its log goes to a file, never a pipe: this process waits on the tests without reading a pipe,
  // and the server stops dead once one fills (on Linux, after a few hundred requests).
  serverLog = path.join(work, 'server.log');
  const logFile = fs.openSync(serverLog, 'w');
  server = spawn(php, ['-S', `127.0.0.1:${port}`, router], { cwd: path.join(api, 'public'), env, stdio: ['ignore', logFile, logFile] });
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

  // The seal, checked the way deploy:check checks it, after everything the tests wrote.
  const out = artisan('tinker', '--execute', 'echo "SEAL ".json_encode(\\Nevela\\Laravel\\Activity\\Chain::verify());');
  const seal = JSON.parse(out.slice(out.lastIndexOf('SEAL ') + 5).trim());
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
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(status);
