#!/usr/bin/env node
// Create a new Nevela app: a Laravel API, with a public site and a staff admin (Next.js), an Expo phone app, or both.
//
//   bun create nevela@latest my-app
//   pnpm create nevela my-app
//   npm create nevela@latest my-app
//
// No dependencies on purpose: this runs before anything is installed.

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { banner } from './banner.mjs';
import { choiceProblem, decide, defaultPackageManager, MAILERS, runBin, THEMES, TIERS, withMail, withPhoneTheme, withSiteTheme } from './choices.mjs';
import { PHP_LINE, phpIsRecentEnough, phpVersionOf } from './requirements.mjs';
import { ATTEMPTS, worthRetrying } from './composer.mjs';
import { isNewer, latestRelease, onPackagist } from './packagist.mjs';
import { createProgress, took } from './progress.mjs';
import { COMMANDS, findProject, forward, upgrade } from './project.mjs';
import { shellLine, spawnCommand, windows } from './shell.mjs';
import { latestVersion, newerVersion, runVersion } from './selfupdate.mjs';
import { copiesOnPath, createCommand, globalInstall, installCommand, removeCommand } from './tool.mjs';
import { copyLaravelPackage, copyMobileTemplate, copySharedTemplate, copyWebTemplate, fromRepository, mobileScheme, templateRecord } from './template.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version;
const DOCS = 'https://nevela-docs.vercel.app';

/**
 * The account every new app starts with, so there is something to sign in as straight
 * away. It is created in the app's local database, never in code or a migration, so it
 * does not follow the app to a server.
 *
 * It is the app's administrator. Ten sample users are made beside it, with the same
 * password: two editors and eight users, so the Users screen, the roles and what each
 * of them is allowed to see have something to show on the first run.
 */
const ADMIN = { name: 'Admin', email: 'admin@example.com', password: 'password' };

/** Bits of colour the terminal has: 24, 8, 4, 1 for none, and 0 when this isn't going to a terminal. */
const depth = process.stdout.isTTY ? process.stdout.getColorDepth() : 0;
const colour = (code) => (text) => (depth > 1 ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = colour(1);
const dim = colour(2);
const green = colour(32);
const red = colour(31);
// Indigo where there are 256 colours to pick it from; magenta where there are 16.
const indigo = colour(depth >= 8 ? '38;5;99' : '95');

/**
 * The list of what is being made, one line each. In a terminal the line in hand moves;
 * in a log or CI each step is one finished line. The old Windows console can't draw the
 * spinner's braille, so it gets a plain one: Windows Terminal and Git Bash say who they are.
 */
const progress = createProgress({
  stream: process.stdout,
  live: Boolean(process.stdout.isTTY) && depth > 1,
  braille: process.platform !== 'win32' || Boolean(process.env.WT_SESSION || process.env.TERM_PROGRAM || /^xterm/.test(process.env.TERM ?? '')),
  paint: { dim, green, red },
});
const step = progress.step;
// Stopped half way through a step, the cursor comes back.
process.on('exit', () => progress.restore());
process.on('SIGINT', () => {
  progress.restore();
  process.stdout.write('\n');
  process.exit(130);
});

/**
 * Whether `nevela` was typed, as opposed to create-nevela (`pnpm create nevela`). Kept in
 * the environment so a newer installer this one hands over to knows it too.
 */
const startedAsNevela = /^nevela(\.mjs)?$/.test(path.basename(process.argv[1] ?? ''));
const typedNevela = startedAsNevela || process.env.NEVELA_TYPED === 'nevela';
if (typedNevela) process.env.NEVELA_TYPED = 'nevela';

/** The name, large. Once per run: an installer that handed over to a newer one has shown it. */
function showTitle() {
  console.log(banner({ version: VERSION, depth, columns: process.stdout.columns ?? 80, compact: Boolean(process.env.NEVELA_HANDED_OVER) }));
}

/** The help, with the install and create commands for this computer's package manager. */
const help = (pm = detectPackageManager()) => `  Create a new Nevela app: a Laravel API, with a public site and a staff admin, a phone app, or all of them.

  ${bold('Get the nevela command')}  (once; everything below is then this short)
    ${installCommand(pm)}

  ${bold('Anywhere')}
    nevela new [name] [options]   Create an app. It asks for the name, which apps it should
                                  have and how it sends email, unless you say with the options.
                                  Without the command: ${createCommand(pm, '<name>')}
    nevela update                 Update the nevela command itself to the latest version
    nevela --version              Which version the nevela command is, and this app when in one

  ${bold('Inside an app')}
    nevela upgrade             Bring this app to the latest Nevela: the package and the dashboard
    nevela dev                 Run the API and the web apps
    nevela share               The API on a public https address while it runs: Telegram, Slack, AI apps
    nevela status              Check versions, migrations, users and the dashboard
    nevela resource <Name> --fields="…" [--seed]
    nevela field <Name> <field>  Add a field to a resource, and its column
    nevela adopt <table>       Make a resource of a table you already have
    nevela resource:remove <Name>  Take a resource out again: shows what it would do, --force does it
    nevela blog                Give the site a blog, if it was created without one
    nevela publish             Write config/nevela.php, to change settings that have no .env variable
    nevela deploy:check        On the server: the scheduler, a queue worker, mail and the dashboard
    nevela openapi [--output=openapi.json]  The API as an OpenAPI document, from the resources
    nevela push <email>        Send a test push to someone's phones, and show what became of it
    nevela backup [--list]     Back up the database now; backup:restore <name> puts one back
    nevela seed | user | generate | migrate | trash | disposable | artisan <command>

  ${bold('Options')}
    --tier <web|both|mobile|admin>
                               Which apps. web: a public site with a customer area (apps/web), a
                               staff admin (apps/admin) and the API. both: those and a phone app
                               (Expo). mobile: the API and a phone app. admin: the API and the
                               admin, with no public site. Default: web.
    --theme <name>             The look of the web apps and the phone app: mono (the default),
                               default, coral, amber, sky, emerald, aurola, atlas, aurora, pulse
                               or checker. Change it later in apps/web/lib/site.ts.
    --mail <resend|brevo|smtp> How it sends email on a server. Default: resend. On this computer
                               emails go to the log until you set MAIL_MAILER in apps/api/.env.
    --pm <bun|npm|pnpm|yarn>   Package manager for the web apps and the phone app. Default: the
                               one you ran this with if that was pnpm, yarn or bun; otherwise
                               bun, where it is installed, and npm where it isn't.
    --no-install               Don't install the web apps' or the phone app's dependencies.
    --no-user                  Don't create the starter admin account, or the sample users.
    --no-sample-users          Create the admin only, without the ten sample users.
    --no-blog                  Leave out the blog: the Post resource, its sample posts and /blog.
    --mobile                   The same as --tier both: a phone app beside the site and the admin.
    --fast                     Leave out PHPUnit, Pint and Laravel's other development packages.
                               About a third quicker. Add them later: cd apps/api && composer install
    --no-git                   Don't run git init.
    --bundled-package          Use the copy of nevela/laravel that ships with this installer
                               instead of the release on Packagist.
    -y, --yes                  Ask nothing: a web app that sends with Resend, unless the options say.
    -h, --help                 Show this.
    -v, --version              Show the version. Piped or captured, the number alone.

  ${bold('Needs')}  PHP ${PHP_LINE}+, Composer, Node.js 20+. How to get them: ${DOCS}/start/setup/
  ${bold('Docs')}   ${DOCS}
`;

function fail(message, detail) {
  console.error(`\n  ${red('✖')} ${message}`);
  if (detail) console.error(`\n${detail.trim().split('\n').map((line) => `    ${line}`).join('\n')}`);
  console.error('');
  process.exit(1);
}

/** Run a command. Quiet unless it fails, when its output is the error message. */
function run(command, args, { cwd, interactive = false, allowFailure = false } = {}) {
  const result = spawnCommand(command, args, { cwd, stdio: interactive ? 'inherit' : 'pipe', encoding: 'utf8' });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error || result.status !== 0) {
    if (allowFailure) return { ok: false, output, status: result.status };
    fail(`\`${command} ${args.join(' ')}\` failed.`, output || String(result.error ?? ''));
  }
  return { ok: true, output, status: 0 };
}

/**
 * Start a command and carry on. Its output goes to a file rather than a pipe: the steps
 * that follow block this process for minutes, and a pipe nobody is reading fills up and
 * stalls the command.
 */
function start(command, args, { cwd }) {
  const log = path.join(os.tmpdir(), `create-nevela-${process.pid}-${command}.log`);
  const out = fs.openSync(log, 'w');
  const started = Date.now();
  const child = windows
    ? spawn(shellLine(command, args), { cwd, shell: true, stdio: ['ignore', out, out] })
    : spawn(command, args, { cwd, stdio: ['ignore', out, out] });
  const done = new Promise((resolve) => {
    const finish = (ok) => {
      fs.closeSync(out);
      const output = fs.readFileSync(log, 'utf8');
      // This process hears about the exit only once the blocking steps let it. The log's
      // last write is when the command really finished.
      const ended = Math.max(started, Math.min(Date.now(), fs.statSync(log).mtimeMs));
      fs.rmSync(log, { force: true });
      resolve({ ok, output, seconds: (ended - started) / 1000 });
    };
    child.on('error', () => finish(false));
    child.on('close', (code) => finish(code === 0));
  });
  return { done };
}

/**
 * Run a command without blocking, handing each line of its output to `onLine`. For the one
 * long step, so there is something to show while it works. Fails like run() does.
 */
/** Run a command, handing each line it prints to `onLine`. Resolves to whether it worked, and all it printed. */
function runLive(command, args, { cwd, onLine }) {
  return new Promise((resolve) => {
    const child = windows
      ? spawn(shellLine(command, args), { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let rest = '';
    const read = (chunk) => {
      output += chunk;
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) onLine?.(line);
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.on('error', (error) => fail(`\`${command} ${args.join(' ')}\` failed.`, String(error)));
    child.on('close', (code) => resolve({ ok: code === 0, output, status: code }));
  });
}

function available(command, args = ['--version']) {
  const result = spawnCommand(command, args, { stdio: 'pipe', encoding: 'utf8' });
  return result.status === 0 ? `${result.stdout}${result.stderr}` : null;
}


function parseArgs(argv) {
  const options = { name: undefined, pm: undefined, install: true, user: true, samples: true, blog: true, git: true, yes: false, bundledPackage: false, devTools: true, mobile: false, tier: undefined, mail: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      showTitle();
      console.log(help());
      process.exit(0);
    } else if (arg === '-v' || arg === '--version') {
      console.log(VERSION);
      process.exit(0);
    } else if (arg === '-y' || arg === '--yes') options.yes = true;
    else if (arg === '--no-install') options.install = false;
    else if (arg === '--no-user') options.user = false;
    else if (arg === '--no-sample-users') options.samples = false;
    else if (arg === '--no-blog') options.blog = false;
    else if (arg === '--mobile' || arg === '--expo') options.mobile = true;
    else if (arg === '--no-git') options.git = false;
    else if (arg === '--no-dev-tools' || arg === '--fast') options.devTools = false;
    else if (arg === '--bundled-package') options.bundledPackage = true;
    else if (/^--(tier|mail|theme)(=|$)/.test(arg)) {
      const key = arg.slice(2).split('=')[0];
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      // Given without a value, it isn't left off: the default would be a choice nobody made.
      if (value === undefined || value === '' || value.startsWith('-')) {
        options.problem ??= `--${key} needs a value: ${Object.keys({ tier: TIERS, mail: MAILERS, theme: THEMES }[key]).join(', ')}.`;
        if (value?.startsWith('-')) i--;
      } else options[key] = value;
    }
    else if (arg === '--pm') options.pm = argv[++i];
    else if (arg.startsWith('--pm=')) options.pm = arg.slice(5);
    // Said once a newer installer has had its chance: the option may be one only it knows.
    else if (arg.startsWith('-')) options.problem ??= `Unknown option ${arg}. Run with --help to see the options.`;
    else if (options.name === undefined) options.name = arg;
    // Possibly the value of an option only a newer installer knows: said after it has had its chance.
    else options.problem ??= `Unexpected argument "${arg}". The app name is "${options.name}".`;
  }
  // A value only a newer installer knows, the same.
  options.problem ??= choiceProblem('tier', options.tier, TIERS) ?? choiceProblem('theme', options.theme, THEMES) ?? choiceProblem('mail', options.mail, MAILERS);
  return options;
}

/**
 * Whether typing `php` works in the shell this was started from. In Git Bash it doesn't
 * when PHP is a php.bat (Laravel Herd): bash won't run a .bat for the bare name. Windows'
 * own shells do, and so does this installer, which is why it got this far.
 */
function phpIsTypeable() {
  if (!windows || !process.env.MSYSTEM) return true;
  const found = spawnCommand('where', ['php'], { stdio: 'pipe', encoding: 'utf8' });
  const first = `${found.stdout ?? ''}`.split(/\r?\n/)[0].trim().toLowerCase();
  return first.endsWith('.exe');
}

/** `nevela <command>` as someone should type it here: through PHP, or through the package manager. */
function nevelaCommand(pm) {
  // Typed as `nevela`, so the command is installed, and it is the shortest of the three.
  if (typedNevela) return 'nevela';
  if (phpIsTypeable()) return 'php nevela';
  return { pnpm: 'pnpm nevela', yarn: 'yarn nevela', bun: 'bun run nevela' }[pm] ?? 'npm run nevela';
}

/** "my-shop" → "My Shop", for the dashboard's title. */
const titleCase = (slug) => slug.split(/[-_]+/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');

/**
 * Bun by default: it installs the web apps and the phone app several times faster, and starts
 * their scripts sooner. Asked for with --pm, or run through `pnpm create`, `yarn create` or
 * `bun create`, that one; npm where Bun isn't installed. The web apps still run on Node in
 * production (`next start`): Bun installs and runs scripts, it isn't their server.
 */
function detectPackageManager(requested) {
  const known = ['bun', 'npm', 'pnpm', 'yarn'];
  if (requested) {
    if (!known.includes(requested)) fail(`--pm must be one of: ${known.join(', ')}.`);
    if (!available(requested)) fail(`${requested} isn't installed, or isn't on your PATH.`);
    return requested;
  }
  return defaultPackageManager(process.env.npm_config_user_agent, available);
}

/** Where the docs say what to install on this computer's system, and in what order. */
function setupGuide(platform = process.platform) {
  const section = platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux';
  return `${DOCS}/start/setup/#${section}`;
}

function checkRequirements() {
  const guide = `How to get it on this computer: ${setupGuide()}`;
  const node = process.versions.node.split('.').map(Number);
  if (node[0] < 20) fail(`Nevela needs Node.js 20 or newer. You have ${process.versions.node}. ${guide}`);

  const php = available('php', ['-v']);
  if (!php) fail(`PHP isn't installed, or isn't on your PATH. Nevela needs PHP ${PHP_LINE} or newer. If you have just installed it, open a new terminal. ${guide}`);
  const version = phpVersionOf(php);
  if (!phpIsRecentEnough(version)) {
    fail(`Nevela runs on the latest PHP, ${PHP_LINE} or newer. You have ${version ? version.join('.') : 'a version I can\'t read'}. ${guide}`);
  }

  if (!available('composer')) fail(`Composer isn't installed, or isn't on your PATH. If you have just installed it, open a new terminal. ${guide}`);
}

/** Sanctum's trait on the User model. `install:api` asks for this by hand; do it for them. */
function addApiTokens(userModel) {
  let source = fs.readFileSync(userModel, 'utf8');
  if (source.includes('HasApiTokens')) return true;
  const withImport = source.replace(/^(use Illuminate\\Notifications\\Notifiable;)$/m, '$1\nuse Laravel\\Sanctum\\HasApiTokens;');
  const withTrait = withImport.replace(/^(\s+use )(HasFactory, Notifiable;)$/m, '$1HasApiTokens, $2');
  if (withImport === source || withTrait === withImport) return false;
  fs.writeFileSync(userModel, withTrait);
  return true;
}

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function writeRootFiles(root, { name, title, pm, admin, samples, blog, site, adminApp, mobile }) {
  const web = site || adminApp;
  write(path.join(root, 'package.json'), `${JSON.stringify({
    name,
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {
      dev: 'php nevela dev',
      nevela: 'php nevela',
      'dev:api': 'cd apps/api && php artisan serve',
      ...(site ? { 'dev:web': `cd apps/web && ${pm} run dev` } : {}),
      ...(adminApp ? { 'dev:admin': `cd apps/admin && ${pm} run dev${site ? ' -- --port 3001' : ''}` } : {}),
      ...(mobile ? { 'dev:mobile': `cd apps/mobile && ${runBin(pm, 'expo start')}` } : {}),
    },
  }, null, 2)}\n`);

  write(path.join(root, '.gitignore'), `node_modules/\nvendor/\n.env\n.env.*\n!.env.example\n${web ? '.next/\n*.tsbuildinfo\nnext-env.d.ts\n' : ''}${mobile ? '.expo/\nexpo-env.d.ts\n' : ''}`);

  const parts = [
    'a Laravel API in `apps/api`',
    ...(site ? ['a public site with a customer area in `apps/web`'] : []),
    ...(adminApp ? ["the staff's admin in `apps/admin`"] : []),
    ...(mobile ? ['an Expo phone app in `apps/mobile`'] : []),
  ];
  const apps = `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}${web ? '' : ', with no web apps'}`;
  const signIn = site && adminApp
    ? 'Staff sign in to the admin at http://localhost:3001/sign-in; customers sign in on the site, at http://localhost:3000, and look after their account at /account. To let them sign up there, set NEVELA_REGISTRATION=true in apps/api/.env.'
    : web ? 'Sign in at http://localhost:3000/sign-in.' : 'Sign in from the phone app (below).';

  write(path.join(root, 'README.md'), `# ${title}

A [Nevela](${DOCS}) app: ${apps}.

## Run it

\`\`\`sh
php nevela dev
\`\`\`

${site && adminApp
    ? 'That starts the Laravel API, the site and the admin together and prints where each is: normally http://127.0.0.1:8000, http://localhost:3000 and http://localhost:3001.'
    : web
    ? 'That starts the Laravel API and the admin together and prints where each is: normally http://127.0.0.1:8000 and http://localhost:3000.'
    : 'That starts the Laravel API, open to your network so a phone on the same Wi-Fi can reach it: normally on port 8000.'} If another program already has a port, it uses the next free one. ${signIn}

To check the app at any time (versions, migrations, users, and whether the API is running where ${web ? 'the web apps look' : 'the phone app looks'} for it):

\`\`\`sh
php nevela status
\`\`\`
${admin ? `
The app starts with an administrator, in your local database only:

| | |
|---|---|
| Email | \`${admin.email}\` |
| Password | \`${admin.password}\` |
${samples ? `
Ten sample users are there as well, with the same password: two editors and eight users, one of them switched off.${web ? ' They are under **Users** in the admin, and what each role may do is under **Roles**.' : ''} Delete them before real use.
` : ''}` : ''}
Everything else runs from this folder too, with \`php nevela\`:

\`\`\`sh
php nevela user        # add someone who can sign in
php nevela status      # versions, migrations, users, and whether the API is running
php nevela upgrade     # bring this app to the latest Nevela
php nevela             # everything it can do
\`\`\`

${mobile ? `## The phone app

\`apps/mobile\` is an [Expo](https://expo.dev) app for iOS and Android. It signs in to the same API with the same accounts.

\`\`\`sh
php nevela dev                        # the API, open to your network while a phone app is in the project
cd apps/mobile && ${runBin(pm, 'expo start').padEnd(16)}      # in another terminal
\`\`\`

Scan the QR code with the Expo Go app on a phone that is on the same Wi-Fi, or press \`a\` or \`i\` for an emulator. More: ${DOCS}/guides/mobile-app/

` : ''}${blog ? `## The blog

The site has a blog at http://localhost:3000/blog. Posts are written under **Posts** in the admin, and a post is on the site once it is published. Its pages are in \`apps/web/app/blog\` and its settings in \`apps/web/lib/blog.ts\`: both are yours to change.

` : ''}## Email

On this computer emails are written to \`apps/api/storage/logs/laravel.log\`, and \`php nevela dev\` prints sign-in and verification codes as well. On a server, set the mail settings that \`apps/api/.env.example\` names in the server's own environment, never in that file, which is committed. Then check with \`php nevela deploy:check\`.

## Add a resource

\`\`\`sh
php nevela resource Product --fields="name:string, sku:string!, price:money, notes:text?"
\`\`\`

That creates the table as well. ${web ? 'Reload the admin: Products is in the sidebar.' : 'Reopen the phone app: Products is under Records.'} Fill it with \`php nevela seed Product\`.

## Before real use

Every policy in \`apps/api/app/Policies\` starts by allowing any signed-in user. Write your rules there.

Docs: ${DOCS}
`);
}

/** `nevela <command>` inside an existing app. Never returns. */
async function inProject(name, args) {
  const project = findProject(process.cwd());
  if (!project) {
    fail(`"${name}" runs inside a Nevela app, and this folder isn't in one.`, `To create an app:  ${typedNevela ? 'nevela new my-app' : createCommand(detectPackageManager())}`);
  }
  if (name !== 'upgrade') process.exit(forward(project, name, args));

  // The name first, before anything that waits on the network. A newer installer this
  // one hands over to knows it has been shown, and prints one line in its place.
  showTitle();

  // Upgrading is the one command that must not run on stale code itself: it is the newest
  // installer that knows what an older app needs repaired. So even a nevela command that
  // hasn't been updated in a while upgrades an app correctly.
  if (!process.env.NEVELA_NO_SELF_UPDATE && !fromRepository) {
    const newer = await newerVersion(VERSION);
    if (newer) {
      const status = await runVersion(newer, ['upgrade', ...args]);
      if (status !== null) process.exit(status);
    }
  }
  const before = appVersion(project);
  const looking = args.includes('--check') ? ' (checking only: nothing will be changed)' : '';
  console.log(`  ${indigo(`Nevela upgrade — this app: ${before ? `v${before}` : 'Nevela not installed in it yet'}`)}${dim(looking)}\n`);
  const releases = await latestRelease();
  const status = await upgrade(project, args, {
    latest: releases,
    say: (line) => console.log(`  ${green('✔')} ${line}`),
    warn: (line) => console.log(`  ${red('!')} ${line}`),
  });
  // Where it ended up, read from the app itself and not from what was asked for.
  if (status === 0 && !args.includes('--check') && !args.includes('--undo')) {
    const now = appVersion(project);
    if (now) {
      console.log(`\n  ${green(`✔ ${now === before ? `This app is on Nevela v${now}, the version it was on.` : `This app is now on Nevela v${now}.`}`)}\n`);
    }
    // A release is on Packagist a few minutes before every Composer can see it. Finishing
    // on the older one without a word would look like there was nothing newer.
    const behind = behindNotice(now, releases);
    if (behind) console.log(`${behind}\n`);
  }
  process.exit(status);
}

/**
 * How the copy that is running was installed, or null when it isn't the installed command.
 * The folder it was started through is passed as well as the one its files are in: under
 * pnpm 11 only the first says it is pnpm's.
 */
function installed() {
  if (fromRepository) return null;
  const startedFrom = process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : here;
  return globalInstall(here, fs.existsSync, startedFrom);
}

/** What typing `nevela` runs now, as "x.y.z", or null when that can't be found out. */
function versionOnPath() {
  const answer = spawnCommand('nevela', ['--version'], { stdio: 'pipe', encoding: 'utf8' });
  return /^\d+\.\d+\.\d+$/m.exec(`${answer.stdout ?? ''}`)?.[0] ?? null;
}

/** The launcher of the nevela command in `dir`: the file the shell runs. */
const launcherIn = (dir) => path.join(dir, windows ? 'nevela.cmd' : 'nevela');

/** The version of the nevela command in `dir`, as "x.y.z", or null when it won't say. */
function copyVersion(dir) {
  const file = launcherIn(dir);
  const answer = windows
    ? spawnSync(`"${file}" --version`, { shell: true, stdio: 'pipe', encoding: 'utf8' })
    : spawnSync(file, ['--version'], { stdio: 'pipe', encoding: 'utf8' });
  return /^\d+\.\d+\.\d+$/m.exec(`${answer.stdout ?? ''}`)?.[0] ?? null;
}

/**
 * Say so when the nevela command is installed more than once. Only the first on the PATH
 * ever runs, so an update to one of the others looks like an update that did nothing.
 * The one to keep is the newest, which is not always the one that runs.
 */
function otherCopies() {
  const copies = copiesOnPath().map((dir) => ({ dir, version: copyVersion(dir) }));
  if (copies.length < 2) return;
  let keep = copies[0];
  for (const copy of copies) {
    if (copy.version && (!keep.version || isNewer(copy.version, keep.version))) keep = copy;
  }
  const width = Math.max(...copies.map((copy) => copy.dir.length));
  console.log(`\n  ${red('!')} The nevela command is installed ${copies.length} times. Typing ${bold('nevela')} runs the first of these:`);
  for (const copy of copies) console.log(`      ${copy.dir.padEnd(width)}  ${copy.version ? `v${copy.version}` : ''}`);
  console.log(keep === copies[0]
    ? `    Keep that one and remove the rest, so there is one to keep up to date:`
    : `    The one that runs is not the newest. Remove the others, and ${bold(`v${keep.version}`)} is what ${bold('nevela')} runs:`);
  const launcher = (dir) => {
    try {
      return fs.readFileSync(launcherIn(dir), 'utf8').slice(0, 4000);
    } catch {
      return '';
    }
  };
  const removals = new Set(copies.filter((copy) => copy !== keep).map((copy) => removeCommand(copy.dir, launcher(copy.dir))));
  for (const removal of removals) console.log(`      ${bold(removal)}`);
}

/**
 * What to say when an upgrade finished on a version older than the newest release, or null
 * when it didn't. `now` is what the app has, `latest` what Packagist lists.
 */
function behindNotice(now, latest) {
  if (!now || !latest || !isNewer(latest, now)) return null;
  return [
    `  ${red('!')} Nevela ${bold(`v${latest}`)} is out, and Composer didn't bring it in.`,
    `    A release takes a few minutes to reach Composer. Run ${bold('nevela upgrade')} again shortly.`,
    `    ${dim(`Still on v${now} after that? This says what holds it back: cd apps/api && composer why-not nevela/laravel ${latest}`)}`,
  ].join('\n');
}

/** The version of Nevela an app has installed, read from the package, or null. */
function appVersion(project) {
  try {
    const source = fs.readFileSync(path.join(project.api, 'vendor', 'nevela', 'laravel', 'src', 'Nevela.php'), 'utf8');
    return /const VERSION = '([^']+)'/.exec(source)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * `nevela --version`, from anywhere: the command's version, and the app's when in one.
 * `nevela version` is the same thing by its older name.
 */
function showVersion() {
  const project = findProject(process.cwd());
  const install = installed();
  console.log(`\n  ${indigo(bold('Nevela command'))}   ${bold(`v${VERSION}`)}${install ? `  ${dim(`installed with ${install.manager}`)}` : ''}`);
  if (project) {
    const app = appVersion(project);
    if (app === null) {
      console.log(`  ${indigo(bold('This app'))}         ${dim("Nevela isn't installed in it yet. Run: cd apps/api && composer install")}`);
    } else {
      const behind = isNewer(VERSION, app);
      console.log(`  ${indigo(bold('This app'))}         ${bold(`v${app}`)}${behind ? `  ${dim('To bring it to the latest:')} ${bold('nevela upgrade')}` : ''}`);
    }
  }
  otherCopies();
  console.log('');
}

/**
 * Why `name` can't be the new app's name, or null when it can.
 */
function nameProblem(name) {
  if (name === '') return 'Type a name, for example my-app.';
  if (!/^[a-z0-9][a-z0-9-_]*$/.test(name)) {
    return `"${name}" can't be used as a name. Use lowercase letters, numbers and dashes, for example my-app.`;
  }
  const root = path.resolve(process.cwd(), name);
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) return `${root} already exists and isn't empty.`;
  return null;
}

/**
 * Ask what the app is called, until the answer is a name that can be used. Only when the
 * name was left off.
 */
async function askName() {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C or the end of input, at the question: leave, having created nothing.
  const closed = new Promise((resolve) => prompt.once('close', () => resolve(null)));
  prompt.on('SIGINT', () => prompt.close());
  try {
    for (;;) {
      const answer = await Promise.race([prompt.question(`  ${green('What is the name of your app?')} `).catch(() => null), closed]);
      if (answer === null) {
        console.log('\n');
        process.exit(130);
      }
      const problem = nameProblem(answer.trim());
      if (problem === null) return answer.trim();
      console.log(`  ${red('✖')} ${problem}\n`);
    }
  } finally {
    prompt.close();
  }
}

/**
 * Ask one of a few things by number, until the answer is one of them. Enter takes the first.
 * Ctrl+C or the end of input leaves, having created nothing.
 */
async function askChoice(question, choices) {
  const keys = Object.keys(choices);
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise((resolve) => prompt.once('close', () => resolve(null)));
  prompt.on('SIGINT', () => prompt.close());
  try {
    console.log(`  ${green(question)}`);
    keys.forEach((key, i) => console.log(`    ${bold(`${i + 1}`)}  ${choices[key].label.padEnd(15)} ${dim(choices[key].detail)}`));
    for (;;) {
      const answer = await Promise.race([prompt.question(`  ${dim(`1-${keys.length}, Enter for ${choices[keys[0]].label}:`)} `).catch(() => null), closed]);
      if (answer === null) {
        console.log('\n');
        process.exit(130);
      }
      const typed = answer.trim().toLowerCase();
      const picked = typed === '' ? keys[0] : keys[Number(typed) - 1] ?? keys.find((key) => key === typed || choices[key].label.toLowerCase() === typed);
      if (picked) {
        console.log('');
        return picked;
      }
      console.log(`  ${red('✖')} Type a number from 1 to ${keys.length}.\n`);
    }
  } finally {
    prompt.close();
  }
}

/**
 * `nevela update`, from anywhere: update the nevela command itself.
 *
 * As in Grit, updating the tool and upgrading an app are two commands. This one doesn't
 * touch any app; it ends by saying how to upgrade the one you are in, if you are in one.
 *
 * It returns instead of calling process.exit(): on Windows, exiting in the same moment a
 * fetch() has just finished trips an assertion inside Node and prints a crash.
 */
async function updateTool(args) {
  const project = findProject(process.cwd());
  const install = installed();

  if (!install) {
    // Run through npx or `pnpm dlx`, which fetch the latest every time, started by an
    // older nevela command that fetched this one to do its work, or a copy in a project's
    // own node_modules. There is no installed command to update. Inside an app, "update" used to mean "upgrade this app", and
    // instructions saying so are still around, so that is what it does.
    if (project) {
      console.log(`\n  ${dim(`"update" now updates the nevela command, and an app is brought up to date with "upgrade". Upgrading this app.`)}`);
      await inProject('upgrade', args);
    }
    showTitle();
    console.log(`  The nevela command isn't installed on this computer, so there is nothing to update.`);
    console.log(`  To install it:  ${bold(installCommand(detectPackageManager()))}`);
    console.log(`  Then, anywhere: ${bold('nevela new my-app')}   and inside an app: ${bold('nevela upgrade')}, ${bold('nevela dev')}\n`);
    return;
  }

  showTitle();
  console.log(`  ${indigo(`Nevela self-update — current: v${VERSION}`)}\n`);
  console.log(`  ${dim('→ Checking npm for the latest release…')}\n`);
  const latest = await latestVersion();
  const newer = latest !== null && isNewer(latest, VERSION) ? latest : null;
  if (latest === null) {
    // Not the same as being up to date, so it isn't reported as that.
    console.log(`  ${red('!')} Couldn't reach npm to see whether there is a newer nevela than ${bold(VERSION)}. Nothing was changed.`);
    console.log(`    Try again when you are online, or run:  ${install.command().join(' ')}`);
    process.exitCode = 1;
  } else if (!newer) {
    console.log(`  ${green(`✔ Already on the latest version (v${VERSION}). Nothing to do.`)}`);
  } else {
    // The version by number, not "latest": pnpm holds "latest" back for a day.
    const [command, ...rest] = install.command(newer);
    console.log(`  Updating v${VERSION} → ${bold(`v${newer}`)} ${dim(`(${[command, ...rest].join(' ')})`)}\n`);
    const result = spawnCommand(command, rest, { stdio: 'inherit' });
    if (result.error || result.status !== 0) {
      fail(`Couldn't update the nevela command.`, `Run it yourself to see why:  ${[command, ...rest].join(' ')}`);
    }
    // The package manager saying so isn't the same as the command being newer: ask it.
    const now = versionOnPath();
    if (now === newer || now === null) {
      console.log(`\n  ${green(`✔ Updated to v${newer}.`)} ${dim('Every nevela command, and every app you create from now on, uses it.')}`);
    } else {
      console.log(`\n  ${red('!')} ${install.manager} installed ${bold(`v${newer}`)}, but typing ${bold('nevela')} still runs ${bold(`v${now}`)}.`);
      if (copiesOnPath().length < 2) {
        console.log(`    Open a new terminal and run ${bold('nevela version')}. If it still says v${now}, the copy that runs was installed another way.`);
      }
      process.exitCode = 1;
    }
  }
  otherCopies();
  if (project) {
    console.log(`  ${dim('This app is not changed by that. To bring it to the latest Nevela:')} ${bold('nevela upgrade')}`);
  }
  console.log('');
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'new') argv.shift();
  else if (argv[0] === 'update') return updateTool(argv.slice(1));
  else if (argv[0] === 'version') return showVersion();
  else if ((argv[0] === '--version' || argv[0] === '-v') && argv.length === 1) {
    // To a person, the whole answer. To a script (and to `nevela update`, which asks
    // this of the installed command to check its work), the number and nothing else.
    if (process.stdout.isTTY) return showVersion();
    console.log(VERSION);
    return;
  }
  else if (COMMANDS.includes(argv[0])) await inProject(argv[0], argv.slice(1));
  else if (argv[0] === 'help' || (startedAsNevela && argv.length === 0)) {
    // `nevela` on its own says what it can do. `pnpm create nevela` on its own starts an
    // app, and so does a newer installer that an older `nevela new` handed over to.
    showTitle();
    console.log(help());
    return;
  }
  const options = parseArgs(argv);

  showTitle();

  // A package manager may hand over an older installer than the newest: pnpm skips versions
  // published in the last few hours, and both pnpm and npm cache. Fetch the newest and let
  // it do the work. Skipped when running from the repository, which is always its own version.
  let outdated = null;
  if (!process.env.NEVELA_NO_SELF_UPDATE && !fromRepository) {
    const newer = await newerVersion(VERSION);
    if (newer) {
      console.log(`  ${dim(`Your package manager served ${VERSION}. Fetching ${newer}, the latest…`)}`);
      const status = await runVersion(newer, argv);
      if (status !== null) process.exit(status);
      outdated = `  ${red('!')} Couldn't fetch create-nevela ${bold(newer)}, so this is ${VERSION}. To get it: ${bold(createCommand(detectPackageManager(), options.name ?? 'my-app'))}\n`;
      console.log(outdated);
    }
  }
  if (options.problem) fail(options.problem);

  let name = options.name;
  if (name === undefined) {
    // Nobody to ask: say what to type instead.
    if (options.yes || !process.stdin.isTTY) fail(`Give the app a name: ${typedNevela ? 'nevela new my-app' : createCommand(detectPackageManager())}`);
    name = await askName();
    console.log('');
  } else {
    const problem = nameProblem(name);
    if (problem) fail(problem);
  }

  const root = path.resolve(process.cwd(), name);

  // Which apps, the look, and how mail is sent: asked only of someone at a terminal, and only what no option said.
  const asking = !options.yes && process.stdin.isTTY;
  const { tier, theme, mail } = await decide(options, asking ? askChoice : null);
  const { site: hasSite, admin: hasAdmin, mobile: hasMobile } = TIERS[tier];
  const hasWeb = hasSite || hasAdmin;
  // The blog is pages of the public site: with no site there is nowhere for it.
  if (!hasSite) options.blog = false;

  checkRequirements();
  const pm = detectPackageManager(options.pm);
  const title = titleCase(name);
  const api = path.join(root, 'apps', 'api');
  const web = path.join(root, 'apps', 'web');
  const adminApp = path.join(root, 'apps', 'admin');
  // The Next.js apps this project has: the site (apps/web) and the staff's admin (apps/admin).
  const webApps = [...(hasSite ? [{ app: 'site', dir: web, label: 'Site' }] : []), ...(hasAdmin ? [{ app: 'admin', dir: adminApp, label: 'Admin' }] : [])];
  const began = Date.now();
  const mobile = path.join(root, 'apps', 'mobile');
  const filesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => total + (entry.isDirectory() ? filesIn(path.join(dir, entry.name)) : 1), 0);
  await step('Project folder', (say) => {
    fs.mkdirSync(path.join(root, 'apps'), { recursive: true });
    say.done(path.relative(process.cwd(), root) || name);
  });

  // What the dashboard and the phone app both import: the brand, the themes and the layout.
  copySharedTemplate(path.join(root, 'packages', 'shared'), { title });
  const phoneThemes = path.join(root, 'packages', 'shared', 'themes.ts');
  fs.writeFileSync(phoneThemes, withPhoneTheme(fs.readFileSync(phoneThemes, 'utf8'), theme));

  // The web apps first, so their packages can download while Composer works on Laravel.
  // The two don't touch each other, and Composer is the long part.
  // One template, copied once for each: the site leaves out the dashboard, and the admin the
  // public pages (apps/web/nevela-split.json).
  for (const { app, dir, label } of webApps) {
    await step(label, (say) => {
      copyWebTemplate(dir, { name, title, app });
      const siteFile = path.join(dir, 'lib', 'site.ts');
      fs.writeFileSync(siteFile, withSiteTheme(fs.readFileSync(siteFile, 'utf8'), theme));
      say.done(`Next.js · ${filesIn(dir)} files`);
    });
  }
  // Shared by the web apps and the API, so the API can believe what they tell it about a
  // person's browser (for the list of devices signed in to an account). Made here, per
  // project, and never the same twice.
  const proxySecret = crypto.randomBytes(24).toString('hex');
  for (const { app, dir } of webApps) {
    const other = app === 'site' && hasAdmin
      ? "\n# Where the staff's admin app is: staff who sign in here are offered the way there.\nNEVELA_ADMIN_URL=http://localhost:3001\n"
      : app === 'admin' && hasSite
        ? '\n# Where the public site is: a customer who signs in here is pointed there.\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\n'
        : '';
    write(
      path.join(dir, '.env.local'),
      `# Where the Laravel API is, including its prefix.\nNEVELA_API_URL=http://127.0.0.1:8000/api\n\n# The same value as in apps/api/.env. It lets the API trust this app's word on a visitor's browser.\nNEVELA_PROXY_SECRET=${proxySecret}\n${other}`,
    );
    if (pm === 'pnpm') {
      // Its own workspace file: lets sharp build, and keeps pnpm from adopting a workspace further up.
      write(path.join(dir, 'pnpm-workspace.yaml'), 'allowBuilds:\n  sharp: true\n');
    }
    // Which template this app started from, which of the triple tier's apps it is, and a
    // fingerprint of every file in it. `nevela upgrade` compares against these to tell the
    // files you changed from the ones you didn't, so an update never overwrites your work.
    write(path.join(dir, '.nevela.json'), `${JSON.stringify(templateRecord(VERSION, app), null, 4)}\n`);
  }
  if (hasMobile) {
    await step('Mobile app', (say) => {
      copyMobileTemplate(mobile, { name, title });
      if (pm === 'pnpm') {
        // React Native's tooling expects one flat node_modules. Its own workspace file also
        // keeps pnpm from adopting a workspace further up.
        write(path.join(mobile, 'pnpm-workspace.yaml'), 'nodeLinker: hoisted\n');
      }
      say.done(`Expo · ${filesIn(mobile)} files`);
    });
  }
  writeRootFiles(root, { name, title, pm, admin: options.user ? ADMIN : null, samples: options.user && options.samples, blog: options.blog, site: hasSite, adminApp: hasAdmin, mobile: hasMobile });
  // One after the other, never side by side: two installs at once is what runs a small machine out of memory.
  let queue = Promise.resolve();
  const installIn = (dir) => {
    // Once more if it fails: a first install downloads everything, and one dropped download
    // fails the lot. The second finds most of it in the package manager's cache.
    const once = () => start(pm, ['install'], { cwd: dir }).done;
    const done = queue
      .then(once)
      .then((first) => (first.ok ? first : once().then((second) => (second.ok ? second : { ...second, output: second.output || first.output }))));
    queue = done.then(() => undefined, () => undefined);
    return done;
  };
  const packages = options.install ? webApps.map(({ dir, label }) => ({ label, dir, done: installIn(dir) })) : [];
  const mobilePackages = options.install && hasMobile ? installIn(mobile) : null;

  await step('Laravel app', async (say) => {
    // The skeleton only. Its packages are installed below, once, together with Nevela's.
    const skeleton = ['create-project', 'laravel/laravel', 'apps/api', '--no-install', '--no-scripts', '--no-interaction', '--no-progress', '--prefer-dist'];
    say('downloading the skeleton');
    const created = await runLive('composer', skeleton, {
      cwd: root,
      onLine: (line) => {
        const version = /Installing laravel\/laravel \(([^)]+)\)/.exec(line);
        if (version) say(`laravel/laravel ${version[1]}`);
      },
    });
    if (!created.ok) fail(`\`composer ${skeleton.join(' ')}\` failed.`, created.output);
    const laravel = /Installing laravel\/laravel \(([^)]+)\)/.exec(created.output)?.[1];
    say.done(laravel ? `laravel/laravel ${laravel}` : 'laravel/laravel');
  });

  const packagesIn = await step('Laravel packages', async (say) => {
    const wanted = VERSION.split('.').slice(0, 2).map(Number);
    let nevela = `^${wanted.join('.')}`;
    const manifestFile = path.join(api, 'composer.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    // Laravel asks Composer for an "optimized" autoloader, which means reading every file
    // of every package to index it. On a fresh install each of those ~9,000 files is being
    // read for the first time, and antivirus software scans each one: that single step
    // took over five minutes on Windows. An app in development doesn't need the index.
    // Production gets it with `composer install --no-dev --optimize-autoloader`.
    manifest.config = { ...manifest.config, 'optimize-autoloader': false };
    if (options.bundledPackage || !(await onPackagist(wanted))) {
      // No matching release on Packagist (or --bundled-package): the copy that travels with
      // this installer is placed in the app and installed by path.
      copyLaravelPackage(path.join(root, 'packages', 'nevela-laravel'));
      manifest.repositories = [...(manifest.repositories ?? []), { type: 'path', url: '../../packages/nevela-laravel' }];
      nevela = '@dev';
    }
    // Sanctum and Nevela go into composer.json here, so the one install below does
    // everything. (`php artisan install:api` would add Sanctum in a Composer run of its own,
    // plus a routes/api.php this app doesn't use: Nevela registers its routes itself.)
    // Laravel's resend mailer talks to Resend through Resend's own PHP package.
    // The latest PHP, as Nevela needs: Sevalla's builder also takes the version from here.
    manifest.require = { ...manifest.require, php: `^${PHP_LINE}`, 'laravel/sanctum': '^4.0', 'nevela/laravel': nevela, ...(mail === 'resend' ? { 'resend/resend-php': '^1.0' } : {}) };
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 4)}\n`);

    // A download Composer couldn't write or fetch is tried again: on Windows the first files
    // into a new vendor folder can be refused while antivirus looks at them. What was already
    // downloaded is in Composer's cache, so a second run picks up where the first stopped.
    const install = ['install', '--no-interaction', '--no-progress', '--no-scripts', ...(options.devTools ? [] : ['--no-dev'])];
    let installed = { ok: false, output: '' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      let total = 0;
      let done = 0;
      say('working out which versions fit together');
      installed = await runLive('composer', install, {
        cwd: api,
        onLine: (line) => {
          const operations = /Package operations: (\d+) installs?/.exec(line);
          if (operations) total = Number(operations[1]);
          // Each package is named as it lands, so the wait is something to watch.
          const landed = /- Installing (\S+) .*(?:Extracting archive|Symlinking|Junctioning)/.exec(line);
          if (landed) done++;
          if (total && landed) say(`${Math.min(done, total)}/${total}  ${landed[1]}`);
          else if (total && done === 0) say(`downloading ${total} packages`);
        },
      });
      if (installed.ok) say.done(total ? `${total} packages` : '');
      if (installed.ok || attempt === ATTEMPTS || !worthRetrying(installed.output)) break;
      say(`a download didn't go through: trying again (${attempt + 1} of ${ATTEMPTS})`);
      // Where nothing is rewritten in place (a log, CI), it gets a line of its own.
      if (!process.stdout.isTTY) console.log(`  ${dim(`A download didn't go through. Trying again (${attempt + 1} of ${ATTEMPTS})…`)}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
    }
    if (!installed.ok) {
      fail(
        worthRetrying(installed.output)
          ? `Composer couldn't download Laravel's packages, ${ATTEMPTS} times. On Windows that is usually antivirus holding the files as they arrive. Delete the ${name} folder and run this again: what did arrive is in Composer's cache now. If it keeps happening, add the folder to your antivirus's exclusions.`
          : `\`composer ${install.join(' ')}\` failed.`,
        installed.output,
      );
    }

    return true;
  });

  const tokens = packagesIn && await step('Environment', (say) => {
    // What Composer's create-project scripts would have done, without starting Composer
    // again for each: the .env file, the SQLite database and the app key. The first
    // artisan command is slow for the same reason the index was: files read for the first time.
    const env = path.join(api, '.env');
    if (!fs.existsSync(env) && fs.existsSync(`${env}.example`)) fs.copyFileSync(`${env}.example`, env);
    if (hasWeb && fs.existsSync(env) && !/^NEVELA_PROXY_SECRET=/m.test(fs.readFileSync(env, 'utf8'))) {
      fs.appendFileSync(env, `\n# The same value as in ${webApps.map(({ dir }) => `apps/${path.basename(dir)}/.env.local`).join(' and ')}.\nNEVELA_PROXY_SECRET=${proxySecret}\n`);
    }
    // Changing who can sign in asks the person to confirm it's them first: on for every new app.
    // An app made before it turns it on once its dashboard and phone app can answer the question.
    for (const file of [env, `${env}.example`]) {
      if (fs.existsSync(file) && !/^NEVELA_CONFIRM_ACCESS=/m.test(fs.readFileSync(file, 'utf8'))) {
        fs.appendFileSync(file, '\n# Changing who can sign in (people, roles) asks for the password again, once every few minutes.\nNEVELA_CONFIRM_ACCESS=true\n');
      }
    }
    // A risky sign-in is told to its owner, with a "That wasn't me" link: on for every new app.
    // An app made before records the scores only, until it turns this on.
    for (const file of [env, `${env}.example`]) {
      if (fs.existsSync(file) && !/^NEVELA_SUSPICIOUS_SIGN_INS=/m.test(fs.readFileSync(file, 'utf8'))) {
        fs.appendFileSync(file, "\n# A sign-in from a new device and network, or after wrong passwords, is emailed and pushed to its owner with a \"That wasn't me\" link.\nNEVELA_SUSPICIOUS_SIGN_INS=on\n");
      }
    }
    // The staff's admin app beside the site: links to dashboard pages go there, and its sign-in links come back to it.
    if (hasSite && hasAdmin) {
      for (const file of [env, `${env}.example`]) {
        if (fs.existsSync(file) && !/^NEVELA_ADMIN_URL=/m.test(fs.readFileSync(file, 'utf8'))) {
          fs.appendFileSync(file, "\n# Where the staff's admin app is (apps/admin). On a server: its own address, such as https://admin.example.com.\nNEVELA_ADMIN_URL=http://localhost:3001\n");
        }
      }
    }
    // Where to switch on Google and GitHub, and the keys they need, so nobody has to look the names up.
    if (fs.existsSync(env) && !/^SOCIAL_AUTH_ENABLED=/m.test(fs.readFileSync(env, 'utf8'))) {
      fs.appendFileSync(
        env,
        '\n# Sign in with Google and GitHub: https://nevela-docs.vercel.app/guides/authentication/#google-and-github\n' +
          '# Off until this is true. A provider shows once both its keys are set.\n' +
          'SOCIAL_AUTH_ENABLED=false\nGOOGLE_CLIENT_ID=\nGOOGLE_CLIENT_SECRET=\nGITHUB_CLIENT_ID=\nGITHUB_CLIENT_SECRET=\n',
      );
    }
    // The assistant (staff ask in plain words, a model reads and changes records): on, and needs a model's key.
    // Groq by default, which has a free tier; another provider is NEVELA_ASSISTANT_PROVIDER and its own key.
    for (const file of [env, `${env}.example`]) {
      if (fs.existsSync(file) && !/^GROQ_API_KEY=/m.test(fs.readFileSync(file, 'utf8'))) {
        fs.appendFileSync(
          file,
          '\n# The assistant: https://nevela-docs.vercel.app/guides/assistant/\n' +
            "# Groq by default (free tier: https://console.groq.com/keys). Another provider: NEVELA_ASSISTANT_PROVIDER=anthropic and ANTHROPIC_API_KEY.\n" +
            'GROQ_API_KEY=\n',
        );
      }
    }
    // The assistant in Slack and Telegram (laravel/converse): listened to once an app's keys are set.
    // `php artisan converse:setup telegram` (or slack) makes the bot and fills them in.
    for (const file of [env, `${env}.example`]) {
      if (fs.existsSync(file) && !/^TELEGRAM_BOT_TOKEN=/m.test(fs.readFileSync(file, 'utf8'))) {
        fs.appendFileSync(
          file,
          '\n# The assistant in Slack and Telegram: https://nevela-docs.vercel.app/guides/chat-apps/\n' +
            '# Fill in with php artisan converse:setup telegram (or slack). Answers need a queue worker.\n' +
            'SLACK_BOT_TOKEN=\nSLACK_WEBHOOK_SECRET=\nTELEGRAM_BOT_TOKEN=\nTELEGRAM_BOT_USERNAME=\nTELEGRAM_WEBHOOK_SECRET=\n',
        );
      }
    }
    // After Google or GitHub, the API sends the browser back into the mobile app by its own address.
    // It only does that for addresses it was told about, and this is the app's.
    if (hasMobile && fs.existsSync(env) && !/^NEVELA_APP_REDIRECTS=/m.test(fs.readFileSync(env, 'utf8'))) {
      fs.appendFileSync(env, `\n# Where the mobile app may be sent back to after Google or GitHub sign-in. Comma separated.\nNEVELA_APP_REDIRECTS=${mobileScheme(name)}://\n`);
    }
    // How mail is sent: named for a server in .env.example, kept in the log on this computer.
    // With no dashboard, emails carry codes and nothing asks where the dashboard is.
    for (const [file, server] of [[env, false], [`${env}.example`, true]]) {
      if (!fs.existsSync(file)) continue;
      let text = withMail(fs.readFileSync(file, 'utf8'), mail, { server });
      if (!hasWeb) text = `${text.replace(/\n*$/, '\n')}\n# This app has no dashboard: an API and a phone app.\nNEVELA_DASHBOARD=false\n`;
      fs.writeFileSync(file, text);
    }
    const sqlite = path.join(api, 'database', 'database.sqlite');
    const usesSqlite = /^DB_CONNECTION=sqlite\s*$/m.test(fs.readFileSync(env, 'utf8'));
    if (usesSqlite && !fs.existsSync(sqlite)) fs.writeFileSync(sqlite, '');
    say.done(`.env${usesSqlite ? ' · SQLite' : ''} · mail with ${MAILERS[mail].label} · API tokens`);
    return addApiTokens(path.join(api, 'app', 'Models', 'User.php'));
  });

  let admin = false;
  let samples = false;
  let blog = false;
  let blogMissing = false;
  await step('Database', async (say) => {
    // One artisan process for the app key, Sanctum's migration, the generated files, the
    // migrations, the starter account and the sample users: each separate call would
    // start Laravel again.
    const account = options.user && tokens ? [`--name=${ADMIN.name}`, `--email=${ADMIN.email}`, `--password=${ADMIN.password}`, ...(options.samples ? [] : ['--no-sample-users'])] : [];
    let tables = 0;
    say('starting Laravel for the first time');
    const setup = await runLive('php', ['artisan', 'nevela:setup', ...account, ...(options.blog ? [] : ['--no-blog'])], {
      cwd: api,
      onLine: (line) => {
        // "2026_10_01_000000_create_products_table ...... 12ms DONE"
        const migration = /\d{4}_\d{2}_\d{2}_\d{6}_(\w+) \.{2,}/.exec(line);
        if (!migration) return;
        tables++;
        say(migration[1].replace(/_/g, ' '));
      },
    });
    say.done(tables ? `${tables} migrations` : '');
    if (setup.ok) {
      admin = account.length > 0;
      samples = admin && options.samples;
      blog = options.blog && fs.existsSync(path.join(web, 'app', 'blog', 'page.tsx'));
      // Asked for, and not there: the setup carried on without it, and the person is told.
      blogMissing = options.blog && !blog;
      return;
    }
    // 2: the app is set up and only the starter account could not be created.
    if (setup.status === 2) return;
    if (!/"nevela:setup" is not defined/.test(setup.output)) fail('Setting up the database failed.', setup.output);

    // A nevela/laravel from before `nevela:setup` existed: the same steps, one at a time.
    run('php', ['artisan', 'key:generate', '--force', '--no-interaction'], { cwd: api });
    run('php', ['artisan', 'vendor:publish', '--tag=sanctum-migrations', '--no-interaction'], { cwd: api });
    run('php', ['artisan', 'nevela:generate'], { cwd: api });
    run('php', ['artisan', 'migrate', '--force', '--no-interaction'], { cwd: api });
    if (account.length) admin = run('php', ['artisan', 'nevela:user', ...account.filter((arg) => arg !== '--no-sample-users')], { cwd: api, allowFailure: true }).ok;
  });

  // What the database step made, each said: these are what a person looks for first.
  if (admin) progress.note('Administrator', ADMIN.email);
  if (samples) progress.note('Sample users', '2 editors · 8 users');
  if (blog) progress.note('Blog', 'Post resource · 3 posts · /blog');

  /** How many packages an install put in place, from what the package manager printed. */
  const counted = (output) => {
    const found = /(?:added|Packages: \+|Done in .* using .*?)(\d+)/.exec(output) ?? /\+(\d+)\s*$/m.exec(output);
    return found ? `${found[1]} packages` : '';
  };

  // Usually finished long before Composer; the time shown is how long it took, not how long we waited here.
  const notInstalled = [];
  for (const { label, dir, done } of packages) {
    const ok = (await step(`${label} packages`, async (say) => {
      say(`${pm} install`);
      const result = await done;
      say.done(result.ok ? [pm, counted(result.output)].filter(Boolean).join(' · ') : `${pm} install didn't finish`);
      return result;
    }, { failed: (result) => !result.ok })).ok;
    if (!ok) notInstalled.push({ dir, output: (await done).output });
  }

  let mobileInstalled = false;
  if (mobilePackages) {
    mobileInstalled = (await step('Mobile app packages', async (say) => {
      say(`${pm} install`);
      const result = await mobilePackages;
      say.done(result.ok ? [pm, counted(result.output)].filter(Boolean).join(' · ') : `${pm} install didn't finish`);
      return result;
    }, { failed: (result) => !result.ok })).ok;
  }

  if (options.git && available('git') && !run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, allowFailure: true }).ok) {
    await step('Git repository', (say) => {
      const made = run('git', ['init', '--quiet'], { cwd: root, allowFailure: true });
      say.done(made.ok ? 'git init' : "git init didn't work");
      return made;
    }, { failed: (result) => !result.ok });
  }

  // The app in a line, as the list above is the app in detail.
  const made = ['Laravel API', hasSite ? 'site' : null, hasAdmin ? 'admin' : null, hasMobile ? 'phone app' : null, blog ? 'blog' : null].filter(Boolean).join(' · ');
  console.log(`\n  ${green('Created')} ${bold(name)}  ${dim(`${made} · ${took(Date.now() - began)}`)}\n`);
  if (!tokens) {
    console.log(`  ${red('!')} I couldn't add Sanctum's trait to apps/api/app/Models/User.php. Add it by hand:`);
    console.log(`    ${dim('use Laravel\\Sanctum\\HasApiTokens;  and  use HasApiTokens;  inside the class')}\n`);
  }
  if (!options.devTools) {
    console.log(`  ${dim('PHPUnit, Pint and the other development packages were left out. Add them: cd apps/api && composer install')}\n`);
  }
  // The end of what the package manager said, so the reason is on the screen rather than lost.
  const said = (output) => {
    const lines = String(output ?? '').split(/\r?\n/).filter((line) => line.trim()).slice(-6);
    return lines.length ? `${lines.map((line) => `    ${dim(line)}`).join('\n')}\n` : '';
  };
  for (const { dir, output } of notInstalled) {
    console.log(`  ${red('!')} The packages of apps/${path.basename(dir)} didn't install, after a second try. Try again: cd ${name}/apps/${path.basename(dir)} && ${pm} install`);
    console.log(said(output));
  }
  if (mobilePackages && !mobileInstalled) {
    console.log(`  ${red('!')} The mobile app's packages didn't install, after a second try. Try again: cd ${name}/apps/mobile && ${pm} install`);
    console.log(said((await mobilePackages).output));
  }
  console.log('  Next:\n');
  console.log(`    cd ${name}`);
  if (!options.install) for (const { dir } of webApps) console.log(`    cd apps/${path.basename(dir)} && ${pm} install && cd ../..`);
  const nevela = nevelaCommand(pm);
  if (!admin) console.log(`    ${nevela} user   ${dim('# someone to sign in as')}`);
  console.log(`    ${nevela} dev\n`);
  console.log(hasWeb
    ? `  Then open ${hasSite ? `the admin at ${indigo('http://localhost:3001/sign-in')}` : indigo('http://localhost:3000/sign-in')}${admin ? ' and sign in with:' : ''}`
    : `  Then, in another terminal: ${bold(`cd apps/mobile${options.install ? '' : ` && ${pm} install`} && ${runBin(pm, 'expo start')}`)}${admin ? ', and sign in on the phone with:' : ''}`);
  if (admin) {
    console.log(`\n    Email      ${bold(ADMIN.email)}`);
    console.log(`    Password   ${bold(ADMIN.password)}\n`);
    console.log(`  ${dim(`That account is the administrator, and is in this app's local database only. Add your own: ${nevela} user`)}`);
    if (samples) {
      console.log(`  ${dim(`Ten sample users are there too, with the same password: 2 editors and 8 users.${hasWeb ? ' See them under Users, and what each may do under Roles.' : ''}`)}`);
    }
  }
  if (hasSite) console.log(`\n  The site is at ${indigo('http://localhost:3000')}: customers sign in and look after their account there, at /account. To let them sign up, set NEVELA_REGISTRATION=true in apps/api/.env.`);
  if (blog) {
    console.log(`\n  The site has a blog at ${indigo('http://localhost:3000/blog')}, with three posts to start. Write more under Posts in the admin.`);
  } else if (blogMissing) {
    console.log(`\n  The blog couldn't be set up, so this app has none yet. Everything else is in place. Add it later: ${dim(`${nevela} blog`)}`);
  }
  if (hasMobile && !hasWeb) {
    console.log(`\n  ${dim('Scan the QR code with Expo Go on a phone on the same Wi-Fi, or press a or i for an emulator.')}`);
  }
  if (hasMobile && hasWeb) {
    console.log(`\n  The mobile app is in ${bold('apps/mobile')}. With ${nevela} dev running, in another terminal:`);
    console.log(`\n    cd apps/mobile${options.install ? '' : ` && ${pm} install`} && ${runBin(pm, 'expo start')}\n`);
    console.log(`  ${dim('Scan the QR code with Expo Go on a phone on the same Wi-Fi, and sign in with the same account.')}`);
  }
  console.log(`\n  Add ${blog ? 'a' : 'your first'} resource: ${dim(`${nevela} resource Product --fields="name:string, price:money"`)}`);
  console.log(`  It has the ${THEMES[theme].label} look. Change it in ${hasWeb ? 'apps/web/lib/site.ts' : ''}${hasWeb && hasMobile ? ' and ' : ''}${hasMobile ? 'packages/shared/themes.ts' : ''}.`);
  console.log(`  Email goes to apps/api/storage/logs here. On a server, set the ${MAILERS[mail].label} settings apps/api/.env.example names in its environment.`);
  console.log(`  Check the app: ${dim(`${nevela} status`)}   Upgrade it later: ${dim(`${nevela} upgrade`)}   Everything: ${dim(nevela)}`);
  if (nevela !== 'php nevela' && nevela !== 'nevela') {
    console.log(`\n  ${dim(`In this shell "php" isn't a command (your PHP is php.bat), so use ${nevela}. In PowerShell, php nevela works too.`)}`);
  }
  console.log(`  Docs: ${DOCS}/start/quickstart/\n`);
  if (outdated) console.log(outdated);
}

main().catch((error) => fail(error?.message ?? String(error)));
