import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { ATTEMPTS, worthRetrying } from './composer.mjs';
import { choiceProblem, decide, defaultPackageManager, MAILERS, runBin, setEnv, THEMES, TIERS, withMail, withPhoneTheme, withSiteTheme } from './choices.mjs';
import { PHP_LINE, phpIsRecentEnough, phpVersionOf } from './requirements.mjs';
import { banner, ROWS, TAGLINE, WIDTH } from './banner.mjs';
import { get } from './net.mjs';
import { artisanArguments, COMMANDS, findProject, LARAVEL_MAJOR, laravelBehind, lowestOf, repairManifest, repairPhp, repairScripts } from './project.mjs';
import { untar } from './selfupdate.mjs';
import { quote } from './shell.mjs';
import { copiesOnPath, globalInstall, removeCommand } from './tool.mjs';
import { sources, splitFilter, templateRecord } from './template.mjs';

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nevela-test-'));

test('the installed nevela command knows how it was installed, and a fetched one knows it was not', () => {
  const installed = {
    'C:\\Users\\ada\\AppData\\Roaming\\npm\\node_modules\\create-nevela': 'npm',
    '/usr/local/lib/node_modules/create-nevela': 'npm',
    '/home/ada/.nvm/versions/node/v22.4.0/lib/node_modules/create-nevela': 'npm',
    'C:\\Users\\ada\\AppData\\Local\\pnpm\\global\\5\\.pnpm\\create-nevela@0.3.0\\node_modules\\create-nevela': 'pnpm',
    '/home/ada/.local/share/pnpm/global/5/.pnpm/create-nevela@0.3.0/node_modules/create-nevela': 'pnpm',
    '/home/ada/.bun/install/global/node_modules/create-nevela': 'bun',
    '/home/ada/.config/yarn/global/node_modules/create-nevela': 'yarn',
    'C:\\Users\\ada\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\create-nevela': 'yarn',
  };
  const noProjectHere = () => false;
  for (const [dir, manager] of Object.entries(installed)) {
    const install = globalInstall(dir, noProjectHere);
    assert.equal(install?.manager, manager, dir);
    assert.equal(install.command().at(-1), 'create-nevela@latest');
    // An update names the version: pnpm holds "latest" back for a day after a release.
    assert.equal(install.command('1.2.3').at(-1), 'create-nevela@1.2.3');
  }
  assert.deepEqual(globalInstall('/usr/local/lib/node_modules/create-nevela', noProjectHere).command(), ['npm', 'install', '-g', 'create-nevela@latest']);
  assert.deepEqual(globalInstall('/home/ada/.local/share/pnpm/global/5/.pnpm/create-nevela@0.3.0/node_modules/create-nevela', noProjectHere).command('0.4.2'), ['pnpm', 'add', '-g', 'create-nevela@0.4.2']);

  // pnpm 11 keeps the files in its store and a link in its global folder. Node reports the
  // store, which says nothing of pnpm's global folder; the folder it was started through does.
  const store = {
    windows: 'C:\\Users\\ada\\AppData\\Local\\pnpm\\store\\v11\\links\\@\\create-nevela\\0.3.0\\f3af82bf\\node_modules\\create-nevela',
    linux: '/home/ada/.local/share/pnpm/store/v11/links/@/create-nevela/0.3.0/f3af82bf/node_modules/create-nevela',
  };
  assert.equal(globalInstall(store.windows, noProjectHere, 'C:\\Users\\ada\\AppData\\Local\\pnpm\\global\\v11\\9c74-1a10ebfb15d\\node_modules\\create-nevela')?.manager, 'pnpm');
  assert.equal(globalInstall(store.linux, noProjectHere, '/home/ada/.local/share/pnpm/global/v11/9c74-1a10ebfb15d/node_modules/create-nevela')?.manager, 'pnpm');
  // A pnpm home somewhere of its own choosing.
  assert.equal(globalInstall('D:\\tools\\pn\\store\\v11\\links\\@\\create-nevela\\0.3.0\\f3af\\node_modules\\create-nevela', noProjectHere, 'D:\\tools\\pn\\global\\v11\\8754-1a10\\node_modules\\create-nevela')?.manager, 'pnpm');
  // The same store reached from a project is that project's dependency, and never npm's.
  assert.equal(globalInstall(store.linux, noProjectHere, '/home/ada/shop/node_modules/create-nevela'), null);
  assert.equal(globalInstall(store.windows, noProjectHere), null);
  // npm's command is started through a link in a bin folder; its files say it is npm's.
  assert.equal(globalInstall('/usr/local/lib/node_modules/create-nevela', noProjectHere, '/usr/local/bin')?.manager, 'npm');
  // Fetched for one run, however it was reached.
  assert.equal(globalInstall(store.linux, noProjectHere, '/home/ada/.cache/pnpm/dlx/abc123/node_modules/create-nevela'), null);

  // Fetched for one run, or the repository itself: nothing installed to update.
  for (const dir of [
    'C:\\Users\\ada\\AppData\\Local\\npm-cache\\_npx\\3f2a9c\\node_modules\\create-nevela',
    '/home/ada/.npm/_npx/3f2a9c/node_modules/create-nevela',
    '/home/ada/.cache/pnpm/dlx/abc123/node_modules/.pnpm/create-nevela@0.3.0/node_modules/create-nevela',
    'C:\\Users\\ada\\AppData\\Local\\pnpm-cache\\dlx-1234\\node_modules\\create-nevela',
    'C:\\Users\\ada\\AppData\\Local\\Temp\\create-nevela-0.3.0-4242\\package',
    '/tmp/create-nevela-0.3.0-4242/package',
    'D:\\nevela\\packages\\create-nevela',
  ]) {
    assert.equal(globalInstall(dir, noProjectHere), null, dir);
  }

  // A copy in a project's own node_modules is not the global command: updating the global
  // one would not change the copy that is running.
  const projects = ['/home/ada/shop/package.json', 'C:/Users/ada/shop/package.json'];
  const inAProject = (file) => projects.includes(file);
  assert.equal(globalInstall('/home/ada/shop/node_modules/create-nevela', inAProject), null);
  assert.equal(globalInstall('C:\\Users\\ada\\shop\\node_modules\\create-nevela', inAProject), null);
  // pnpm's store inside a project, and a dependency of a dependency.
  assert.equal(globalInstall('/home/ada/shop/node_modules/.pnpm/create-nevela@0.3.0/node_modules/create-nevela', noProjectHere), null);
  assert.equal(globalInstall('/usr/local/lib/node_modules/some-tool/node_modules/create-nevela', noProjectHere), null);
});

test('the name is drawn large in a terminal, in colours it can show, and plainly anywhere else', () => {
  // Six rows of one width, or the letters lean.
  assert.equal(ROWS.length, 6);
  for (const row of ROWS) assert.equal([...row].length, WIDTH);

  const escapes = (text) => [...text.matchAll(/\x1b\[([0-9;]+)m/g)].map((match) => match[1]).filter((code) => code !== '0');
  const full = banner({ version: '1.2.3', depth: 24, columns: 120 });
  assert.ok(full.includes(ROWS[0]) && full.includes(ROWS[5]) && full.includes(`${TAGLINE} v1.2.3`));
  // A colour to a row: the gradient.
  assert.equal(new Set(escapes(full).filter((code) => code.startsWith('38;2;'))).size, 6);
  // 256 colours, and 16: still drawn, in codes those terminals understand.
  assert.equal(new Set(escapes(banner({ version: '1.2.3', depth: 8, columns: 120 })).filter((code) => code.startsWith('38;5;'))).size, 6);
  assert.deepEqual([...new Set(escapes(banner({ version: '1.2.3', depth: 4, columns: 120 })))], ['94', '95', '2']);
  // A terminal with colour switched off (NO_COLOR): the letters, no codes.
  const plain = banner({ version: '1.2.3', depth: 1, columns: 120 });
  assert.ok(plain.includes(ROWS[2]) && !plain.includes('\x1b'));

  // Into a pipe or a file, in a narrow terminal, or after a handover: one line.
  assert.equal(banner({ version: '1.2.3', depth: 0, columns: 120 }), '\n  Nevela v1.2.3\n');
  for (const small of [banner({ version: '1.2.3', depth: 24, columns: WIDTH + 3 }), banner({ version: '1.2.3', depth: 24, columns: 120, compact: true })]) {
    assert.ok(!small.includes('█') && small.includes('Nevela') && small.includes('v1.2.3'));
  }
  // The one line never asks a 16-colour terminal for a colour it doesn't have.
  assert.deepEqual(escapes(banner({ version: '1.2.3', depth: 4, columns: 20 })), ['1;95', '2']);
  assert.deepEqual(escapes(banner({ version: '1.2.3', depth: 8, columns: 20 })), ['1;38;5;99', '2']);
});

test('a second copy of the nevela command on the PATH is found, and the same copy is not counted twice', () => {
  const windowsFiles = [
    'C:\\Users\\ada\\AppData\\Local\\pnpm\\bin\\nevela.cmd',
    'C:\\Users\\ada\\AppData\\Roaming\\npm\\nevela.cmd',
    'C:\\Users\\ada\\AppData\\Roaming\\npm\\nevela',
  ];
  const onWindows = { exists: (file) => windowsFiles.includes(file), real: (file) => file, windows: true };
  const path = 'C:\\Windows;"C:\\Users\\ada\\AppData\\Local\\pnpm\\bin";C:\\Users\\ada\\AppData\\Roaming\\npm\\;c:\\users\\ada\\appdata\\roaming\\npm;;';
  assert.deepEqual(copiesOnPath({ Path: path }, onWindows), ['C:\\Users\\ada\\AppData\\Local\\pnpm\\bin', 'C:\\Users\\ada\\AppData\\Roaming\\npm']);
  assert.deepEqual(copiesOnPath({ PATH: 'C:\\Windows;C:\\Users\\ada\\AppData\\Roaming\\npm' }, onWindows), ['C:\\Users\\ada\\AppData\\Roaming\\npm']);
  assert.deepEqual(copiesOnPath({}, onWindows), []);

  // /bin is a link to /usr/bin on most Linux systems: one copy, seen through two names.
  const links = { '/bin/nevela': '/usr/lib/node_modules/create-nevela/nevela.mjs', '/usr/bin/nevela': '/usr/lib/node_modules/create-nevela/nevela.mjs', '/home/ada/.local/share/pnpm/nevela': '/home/ada/.local/share/pnpm/nevela' };
  const onLinux = { exists: (file) => file in links, real: (file) => links[file], windows: false };
  assert.deepEqual(copiesOnPath({ PATH: '/home/ada/.local/share/pnpm:/usr/local/bin:/bin:/usr/bin' }, onLinux), ['/home/ada/.local/share/pnpm', '/bin']);

  assert.equal(removeCommand('C:\\Users\\ada\\AppData\\Local\\pnpm\\bin'), 'pnpm remove -g create-nevela');
  assert.equal(removeCommand('/home/ada/.local/share/pnpm'), 'pnpm remove -g create-nevela');
  assert.equal(removeCommand('C:\\Users\\ada\\AppData\\Roaming\\npm'), 'npm uninstall -g create-nevela');
  assert.equal(removeCommand('/usr/local/bin'), 'npm uninstall -g create-nevela');
  assert.equal(removeCommand('/home/ada/.bun/bin'), 'bun remove -g create-nevela');
  assert.equal(removeCommand('/home/ada/.yarn/bin'), 'yarn global remove create-nevela');
  // A pnpm home under another name: its launcher still points into pnpm's global folder.
  assert.equal(removeCommand('D:\\tools\\pn\\bin', 'node  "%~dp0\\..\\global\\v11\\9c74-1a10ebfb15d\\node_modules\\create-nevela\\index.mjs" %*'), 'pnpm remove -g create-nevela');
  assert.equal(removeCommand('C:\\Users\\ada\\AppData\\Roaming\\npm', '"%_prog%"  "%dp0%\\node_modules\\create-nevela\\nevela.mjs" %*'), 'npm uninstall -g create-nevela');
});

test('every file the program is made of is published with it', () => {
  // A file left out of "files" works here and is missing for everyone who installs it.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const manifest = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
  const published = new Set(manifest.files);
  const seen = new Set();
  const follow = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(published.has(file), `${file} is imported but is not in package.json "files"`);
    const source = fs.readFileSync(path.join(here, file), 'utf8');
    for (const match of source.matchAll(/(?:from|import\()\s*'\.\/([^']+)'/g)) follow(match[1]);
  };
  for (const entry of Object.values(manifest.bin)) follow(entry);
  assert.ok(seen.has('banner.mjs') && seen.has('net.mjs') && seen.has('index.mjs'));
});

test('a request that cannot be made is an answer of null, not an error', async () => {
  assert.equal(await get('not a url', 1000), null);
  assert.equal(await get('http://example.com/', 1000), null); // https only
});

test('commands map onto artisan the way the php launcher maps them', () => {
  assert.deepEqual(artisanArguments('upgrade', ['--check']), ['nevela:upgrade', '--check']);
  assert.ok(COMMANDS.includes('upgrade') && !COMMANDS.includes('update'), 'update is the nevela command updating itself, handled before these');
  assert.deepEqual(artisanArguments('update', ['--check']), ['nevela:update', '--check']);
  assert.deepEqual(artisanArguments('resource', ['Product', '--fields=name:string']), ['nevela:resource', 'Product', '--fields=name:string', '--migrate']);
  assert.deepEqual(artisanArguments('resource', ['Product', '--no-migrate']), ['nevela:resource', 'Product']);
  assert.deepEqual(artisanArguments('field', ['Invoice', 'dueDate:date']), ['nevela:field', 'Invoice', 'dueDate:date', '--migrate']);
  assert.deepEqual(artisanArguments('field', ['Invoice', 'dueDate:date', '--no-migrate']), ['nevela:field', 'Invoice', 'dueDate:date']);
  assert.deepEqual(artisanArguments('migrate', ['--force']), ['migrate', '--force']);
  assert.ok(COMMANDS.includes('trash'));
  assert.deepEqual(artisanArguments('trash', []), ['nevela:trash']);
  assert.deepEqual(artisanArguments('artisan', ['route:list', '--path=api']), ['route:list', '--path=api']);
});

test('an app is found from any folder inside it', () => {
  const root = scratch();
  fs.mkdirSync(path.join(root, 'apps', 'api'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps', 'web', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'apps', 'api', 'artisan'), '');

  assert.equal(findProject(root).root, root);
  assert.equal(findProject(path.join(root, 'apps', 'web', 'lib')).api, path.join(root, 'apps', 'api'));
  assert.equal(findProject(os.tmpdir()), null);
});

test('a version pinned by the Windows bug gets its caret back', () => {
  const manifest = { require: { 'nevela/laravel': '0.1' } };
  const repairs = repairManifest(manifest, '0.1.4');
  assert.equal(manifest.require['nevela/laravel'], '^0.1');
  assert.equal(repairs.length, 1);

  const fine = { require: { 'nevela/laravel': '^0.1' } };
  assert.deepEqual(repairManifest(fine, '0.1.4'), []);
  assert.equal(fine.require['nevela/laravel'], '^0.1');
});

test('a range that stops short of the newest release is moved to the one that has it', () => {
  // Below 1.0, ^0.1 means 0.1.x only: without this an update to 0.2.0 changes nothing.
  const manifest = { require: { 'nevela/laravel': '^0.1' } };
  const repairs = repairManifest(manifest, '0.2.0');
  assert.equal(manifest.require['nevela/laravel'], '^0.2');
  assert.match(repairs[0], /doesn't reach 0\.2\.0/);

  // A caret with a patch number is moved the same way.
  const patched = { require: { 'nevela/laravel': '^0.1.3' } };
  repairManifest(patched, '0.2.1');
  assert.equal(patched.require['nevela/laravel'], '^0.2');

  // Already wide enough (~0.1 reaches every 0.x), or deliberately something else: left alone.
  for (const [before, latest] of [['^0.2', '0.2.3'], ['^1.2', '1.4.0'], ['^0.3', '0.2.9'], ['~0.1', '0.2.0'], ['dev-main', '0.2.0'], ['>=0.1 <0.2', '0.2.0'], ['@dev', '0.2.0']]) {
    const kept = { require: { 'nevela/laravel': before } };
    assert.deepEqual(repairManifest(kept, latest), [], before);
    assert.equal(kept.require['nevela/laravel'], before);
  }
});

test('an app installed from its own packages folder moves to Packagist', () => {
  const manifest = {
    require: { 'nevela/laravel': '@dev' },
    repositories: [{ type: 'path', url: '../../packages/nevela-laravel' }, { type: 'vcs', url: 'https://example.test/other.git' }],
  };
  const repairs = repairManifest(manifest, '0.1.4');
  assert.equal(manifest.require['nevela/laravel'], '^0.1');
  assert.deepEqual(manifest.repositories, [{ type: 'vcs', url: 'https://example.test/other.git' }]);
  assert.match(repairs[0], /Packagist/);

  // With Packagist unreachable there is no version to move to, so nothing is changed.
  const offline = { require: { 'nevela/laravel': '@dev' }, repositories: [{ type: 'path', url: '../../packages/nevela-laravel' }] };
  assert.deepEqual(repairManifest(offline, null), []);
  assert.equal(offline.repositories.length, 1);
});

test('an older app gains the nevela script and a port-safe dev, and nothing else changes', () => {
  const root = scratch();
  const file = path.join(root, 'package.json');
  fs.writeFileSync(file, JSON.stringify({ name: 'shop', scripts: { dev: 'node scripts/dev.mjs', lint: 'eslint .' } }));

  assert.equal(repairScripts(root).length, 2);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(after.scripts, { dev: 'php nevela dev', lint: 'eslint .', nevela: 'php nevela' });
  assert.deepEqual(repairScripts(root), []);

  // A dev script someone wrote themselves is theirs.
  fs.writeFileSync(file, JSON.stringify({ scripts: { dev: 'turbo dev', nevela: 'php nevela' } }));
  assert.deepEqual(repairScripts(root), []);
});

test('arguments survive the Windows shell', () => {
  assert.equal(quote('--force'), '--force');
  assert.equal(quote('nevela/laravel:^0.1'), '"nevela/laravel:^0.1"'); // ^ is cmd.exe's escape character
  assert.equal(quote('--fields=name:string, kind:enum(a|b)!'), '"--fields=name:string, kind:enum(a|b)!"');
});

test('an npm tarball unpacks, long paths included, and nothing escapes the folder', () => {
  const source = scratch();
  const deep = path.join(source, 'package', 'template', 'web', 'app', 'dashboard', 'a-rather-long-folder-name-for-a-resource', '[id]', 'edit');
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(source, 'package', 'index.mjs'), 'console.log("hello");\n');
  fs.writeFileSync(path.join(deep, 'a-page-with-a-long-name-too-so-the-path-passes-one-hundred-characters.tsx'), 'export default 1;\n');

  // Relative paths only: GNU tar reads "C:\…" as a remote host.
  execFileSync('tar', ['-cf', 'package.tar', 'package'], { cwd: source });
  const archive = path.join(source, 'package.tar');
  const target = scratch();
  untar(fs.readFileSync(archive), target);

  assert.equal(fs.readFileSync(path.join(target, 'package', 'index.mjs'), 'utf8'), 'console.log("hello");\n');
  const unpacked = path.join(target, path.relative(source, deep), 'a-page-with-a-long-name-too-so-the-path-passes-one-hundred-characters.tsx');
  assert.equal(fs.readFileSync(unpacked, 'utf8'), 'export default 1;\n');

  // The same bytes gzipped, as npm serves them.
  const again = scratch();
  untar(zlib.gunzipSync(zlib.gzipSync(fs.readFileSync(archive))), again);
  assert.ok(fs.existsSync(path.join(again, 'package', 'index.mjs')));
});

test('a composer install that failed on a download is tried again, and a real problem is not', () => {
  // As it failed on Windows, three new apps in four: the first file into a new vendor folder refused.
  const refused = `  - Downloading nette/schema (v1.4.0)
    Failed to download nette/schema from dist: The "https://codeload.github.com/nette/schema/legacy.zip/af9fa8a86bfca9b02b10346220db26e62ef942ec" file could not be written to D:\\apps\\shop\\apps\\api/vendor/composer/tmp-87be07877ce347185fbebe888c37a81c.zip: Failed to open stream: Permission denied
    Now trying to download from source`;
  assert.equal(worthRetrying(refused), true);
  assert.equal(worthRetrying('curl error 28 while downloading https://repo.packagist.org/p2/laravel/framework.json: Operation timed out'), true);
  assert.equal(worthRetrying('Could not resolve host: repo.packagist.org'), true);

  // These fail the same way every time: say so at once.
  assert.equal(worthRetrying('Your requirements could not be resolved to an installable set of packages.\n  Problem 1\n    - laravel/framework requires php ^8.3'), false);
  assert.equal(worthRetrying('laravel/framework v13.0.0 requires ext-mbstring * -> it is missing from your system.'), false);
  assert.equal(worthRetrying(''), false);
  // A certificate PHP can't check fails every time, though it is a download that failed.
  assert.equal(worthRetrying('Failed to download laravel/framework from dist: curl error 60 while downloading https://codeload.github.com/laravel/framework/legacy.zip/abc: SSL certificate problem: unable to get local issuer certificate'), false);
  assert.equal(worthRetrying('The "https://repo.packagist.org/packages.json" file could not be downloaded: SSL operation failed with code 1. OpenSSL Error messages: error:0A000086:SSL routines::certificate verify failed'), false);
  assert.ok(ATTEMPTS >= 2);
});

test('the mobile app is copied without what was installed or built, and named for the new app', async () => {
  const { copyMobileTemplate, mobileScheme } = await import('./template.mjs');
  assert.equal(mobileScheme('my-store'), 'my-store');
  assert.equal(mobileScheme('My Store 2'), 'my-store-2');
  assert.equal(mobileScheme('2fast'), 'fast');
  assert.equal(mobileScheme('!!!'), 'app');

  const to = path.join(scratch(), 'mobile');
  copyMobileTemplate(to, { name: 'my-store', title: 'My Store' });

  for (const left of ['node_modules', '.expo', 'dist', 'package-lock.json', 'expo-env.d.ts']) {
    assert.equal(fs.existsSync(path.join(to, left)), false, `${left} is not part of a new app`);
  }
  for (const file of ['app.json', 'package.json', 'tsconfig.json', '.gitignore', 'src/app/_layout.tsx', 'src/app/sign-in.tsx', 'src/lib/api.ts', 'assets/images/icon.png']) {
    assert.ok(fs.existsSync(path.join(to, file)), `${file} is copied`);
  }
  const app = JSON.parse(fs.readFileSync(path.join(to, 'app.json'), 'utf8')).expo;
  assert.deepEqual([app.name, app.slug, app.scheme], ['My Store', 'my-store', 'my-store']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(to, 'package.json'), 'utf8')).name, 'my-store-mobile');
  // The name it shows is the brand's, shared with the dashboard; Metro is told where that is.
  assert.match(fs.readFileSync(path.join(to, 'src/lib/site.ts'), 'utf8'), /name: brand\.name/);
  assert.ok(fs.existsSync(path.join(to, 'metro.config.js')), 'metro.config.js is copied');
});

test('the shared folder is copied next to the apps, with the new app name in the brand', async () => {
  const { copySharedTemplate } = await import('./template.mjs');
  const to = path.join(scratch(), 'packages', 'shared');
  copySharedTemplate(to, { title: 'My "Store"' });

  for (const file of ['brand.ts', 'themes.ts', 'layout.ts', 'shop.ts', 'tabs.ts']) {
    assert.ok(fs.existsSync(path.join(to, file)), `${file} is copied`);
  }
  assert.match(fs.readFileSync(path.join(to, 'brand.ts'), 'utf8'), /name: "My \\"Store\\""/);
  // Both apps reach it through the same alias.
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const app of ['web', 'mobile']) {
    const tsconfig = fs.readFileSync(path.resolve(here, '..', '..', 'apps', app, 'tsconfig.json'), 'utf8');
    assert.match(tsconfig, /"@shared\/\*": \[\s*"\.\.\/\.\.\/packages\/shared\/\*"\s*\]/, `${app} has the @shared alias`);
  }
});

test('a step is one line: what was made, what there is to say about it, and how long it took', async () => {
  const { createProgress, layout, took } = await import('./progress.mjs');
  assert.deepEqual([took(0.4), took(144), took(1900), took(48_240), took(125_000)], ['1ms', '144ms', '1.9s', '48.2s', '2m 5s']);
  // Rounding never shows sixty seconds, or sixty of them in a minute.
  assert.deepEqual([took(59_960), took(119_600)], ['1m 0s', '2m 0s']);

  // Columns line up whatever the label, and nothing passes the edge of a narrow terminal.
  const short = layout({ label: 'Dashboard', detail: 'Next.js · 208 files', time: '174ms', columns: 80 });
  const long = layout({ label: 'Mobile app packages', detail: 'pnpm · 553 packages', time: '1m 1s', columns: 80 });
  assert.equal(short.label.length, long.label.length);
  assert.equal(short.detail.length, long.detail.length);
  const narrow = layout({ label: 'Laravel packages', detail: '37/112  symfony/http-foundation-with-a-long-name', time: '14s', columns: 44 });
  assert.ok(`  x ${narrow.label} ${narrow.detail} ${narrow.time}`.length <= 44);
  assert.match(narrow.detail, /…/);

  const plain = (text) => text;
  const written = [];
  let clock = 0;
  const progress = createProgress({ stream: { write: (text) => written.push(text), columns: 80 }, live: false, paint: { dim: plain, green: plain, red: plain }, now: () => clock });

  // Somewhere that isn't a terminal: one finished line a step, and nothing redrawn.
  const result = await progress.step('Laravel packages', async (say) => {
    say('1/112  laravel/framework');
    clock += 48_240;
    say.done('112 packages');
    return 'kept';
  });
  assert.equal(result, 'kept');
  assert.equal(written.length, 1);
  assert.match(written[0], /^ {2}✔ Laravel packages\s+112 packages\s+48\.2s\n$/);

  // Work that was running before the step began reports its own time.
  await progress.step('Dashboard packages', async () => ({ ok: true, seconds: 36 }));
  assert.match(written[1], /Dashboard packages\s+36\.0s\n$/);

  // A step that says it didn't work ends with a cross, and one that throws still ends its line.
  await progress.step('Git repository', () => ({ ok: false }), { failed: (made) => !made.ok });
  assert.match(written[2], /^ {2}✖ Git repository/);
  await assert.rejects(progress.step('Database', () => { throw new Error('no'); }));
  assert.match(written[3], /^ {2}✖ Database/);

  // In a terminal the line is redrawn in place, the cursor hidden meanwhile and put back.
  const drawn = [];
  const live = createProgress({ stream: { write: (text) => drawn.push(text), columns: 80 }, live: true, paint: { dim: plain, green: plain, red: plain }, now: () => clock });
  await live.step('Database', (say) => { say('create products table'); say.done('14 migrations'); });
  assert.equal(drawn[0], '\x1b[?25l');
  assert.match(drawn[1], /^\r {2}⠋ Database/);
  assert.match(drawn.at(-1), /^\r {2}✔ Database\s+14 migrations.*\n\x1b\[\?25h$/);
});

test('which apps and which mailer: an option decides, else the answer, else web and Resend', async () => {
  // Nobody to ask (CI, -y, a pipe): never a question.
  assert.deepEqual(await decide({}, null), { tier: 'web', theme: 'mono', mail: 'resend' });
  // --mobile from before there were tiers still means a phone app beside the dashboard.
  assert.deepEqual(await decide({ mobile: true }, null), { tier: 'both', theme: 'mono', mail: 'resend' });
  assert.deepEqual(await decide({ tier: 'mobile', theme: 'checker', mail: 'brevo', mobile: true }, null), { tier: 'mobile', theme: 'checker', mail: 'brevo' });

  // Asked only what no option said.
  const asked = [];
  const ask = async (question, choices) => { asked.push(question); return choices === TIERS ? 'mobile' : choices === THEMES ? 'pulse' : 'smtp'; };
  assert.deepEqual(await decide({}, ask), { tier: 'mobile', theme: 'pulse', mail: 'smtp' });
  assert.equal(asked.length, 3);
  asked.length = 0;
  assert.deepEqual(await decide({ tier: 'web', theme: 'atlas' }, ask), { tier: 'web', theme: 'atlas', mail: 'smtp' });
  assert.equal(asked.length, 1);

  assert.equal(choiceProblem('tier', 'desktop', TIERS), '--tier must be one of: web, both, mobile, admin. You gave "desktop".');
  assert.equal(choiceProblem('mail', undefined, MAILERS), null);
  // The triple tier by default: a site, an admin and the API. Web first, so it is what nobody being asked gets.
  assert.deepEqual(Object.fromEntries(Object.entries(TIERS).map(([key, tier]) => [key, [tier.site, tier.admin, tier.mobile]])), {
    web: [true, true, false],
    both: [true, true, true],
    mobile: [false, false, true],
    admin: [false, true, false],
  });
});

test('the site and the admin are one template, each without what the other has', () => {
  const site = splitFilter(sources.web, 'site');
  const admin = splitFilter(sources.web, 'admin');
  const both = splitFilter(sources.web, undefined);
  // The site has no dashboard: customers never download it.
  assert.equal(site('app/dashboard'), true);
  assert.equal(site('app/dashboard/products/page.tsx'), true);
  assert.equal(site('components/dashboard/resource-table.tsx'), true);
  assert.equal(site('app/account/page.tsx'), false);
  assert.equal(site('app/sign-in/page.tsx'), false);
  // The admin has no public pages, and nobody signs up there.
  assert.equal(admin('app/page.tsx'), true);
  assert.equal(admin('app/sign-up/page.tsx'), true);
  assert.equal(admin('app/account'), true);
  assert.equal(admin('app/dashboard/page.tsx'), false);
  assert.equal(admin('app/sign-in/page.tsx'), false);
  // Neither gets the list itself; an app doing both gets everything.
  assert.equal(site('nevela-split.json'), true);
  assert.equal(admin('nevela-split.json'), true);
  assert.equal(both('app/dashboard/page.tsx'), false);
  assert.equal(both('app/page.tsx'), false);

  // The record upgrade goes by says which it is, and has only its own files.
  const record = templateRecord('9.9.9', 'site');
  assert.equal(record.app, 'site');
  assert.ok(record.files['app/account/page.tsx']);
  assert.equal(Object.keys(record.files).some((file) => file.startsWith('app/dashboard/')), false);
  assert.equal(templateRecord('9.9.9', 'admin').files['app/page.tsx'], undefined);
  assert.equal(templateRecord('9.9.9').app, undefined);
});

test('the chosen mailer is named for a server, and emails stay in the log on this computer', () => {
  const skeleton = 'APP_NAME=Laravel\nMAIL_MAILER=log\nMAIL_SCHEME=null\nMAIL_HOST=127.0.0.1\nMAIL_PORT=2525\nMAIL_USERNAME=null\nMAIL_PASSWORD=null\nMAIL_FROM_ADDRESS="hello@example.com"\n';

  const server = withMail(skeleton, 'resend', { server: true });
  assert.match(server, /^MAIL_MAILER=resend$/m);
  assert.match(server, /^RESEND_API_KEY=$/m);
  const local = withMail(skeleton, 'resend', { server: false });
  assert.match(local, /^MAIL_MAILER=log$/m);
  assert.match(local, /set MAIL_MAILER=resend to send them/);

  const brevo = withMail(skeleton, 'brevo', { server: true });
  assert.match(brevo, /^MAIL_MAILER=smtp$/m);
  assert.match(brevo, /^MAIL_HOST=smtp-relay\.brevo\.com$/m);
  assert.match(brevo, /^MAIL_PORT=587$/m);
  assert.match(brevo, /^MAIL_USERNAME=$/m);
  assert.doesNotMatch(brevo, /RESEND/);
  // Each key once: the skeleton's line is changed, not a second one added.
  assert.equal(brevo.match(/^MAIL_HOST=/gm).length, 1);

  const smtp = withMail(skeleton, 'smtp', { server: true });
  assert.match(smtp, /^MAIL_HOST=$/m);

  assert.equal(setEnv('A=1\nB=2\n', 'B', '3'), 'A=1\nB=3\n');
  assert.equal(setEnv('A=1', 'C', 'x'), 'A=1\nC=x\n');
});

test('Nevela runs on the latest PHP: 8.5 or newer, read from php -v', () => {
  assert.equal(PHP_LINE, '8.5');
  assert.deepEqual(phpVersionOf('PHP 8.5.12 (cli) (built: Oct 20 2026 04:19:56) (NTS)'), [8, 5]);
  assert.equal(phpVersionOf('not php'), null);
  for (const version of [[8, 5], [8, 6], [9, 0]]) assert.equal(phpIsRecentEnough(version), true, version.join('.'));
  for (const version of [[8, 4], [8, 3], [7, 4], null]) assert.equal(phpIsRecentEnough(version), false, String(version));
});

test("upgrading brings the app's own PHP requirement to 8.5, once this computer has it", () => {
  const app = () => ({ require: { php: '^8.3', 'nevela/laravel': '^0.37' } });

  const moved = app();
  assert.match(repairPhp(moved, [8, 5]), /"\^8\.3".*"\^8\.5"/);
  assert.equal(moved.require.php, '^8.5');

  // On an older PHP Composer would refuse the app: left as it is.
  const older = app();
  assert.equal(repairPhp(older, [8, 4]), null);
  assert.equal(older.require.php, '^8.3');
  assert.equal(repairPhp(app(), null), null);

  // Already there, or past it: nothing to do.
  for (const php of ['^8.5', '>=8.5', '^8.6', '~8.5.0']) assert.equal(repairPhp({ require: { php } }, [8, 5]), null, php);
  // No PHP requirement at all: not ours to add.
  assert.equal(repairPhp({ require: {} }, [8, 5]), null);
});

test('every alternative of a constraint counts: "^8.5 || ^8.3" still allows 8.3', () => {
  assert.deepEqual(lowestOf('^8.5 || ^8.3'), [8, 3]);
  assert.deepEqual(lowestOf('^8.3|^8.5'), [8, 3]);
  assert.deepEqual(lowestOf('>=8.5'), [8, 5]);
  assert.deepEqual(lowestOf('^13.0'), [13, 0]);
  assert.deepEqual(lowestOf('^12.0|^13.0'), [12, 0]);
  assert.equal(lowestOf('*'), null);

  const reversed = { require: { php: '^8.5 || ^8.3' } };
  assert.match(repairPhp(reversed, [8, 5]), /"\^8\.5"$|is now "\^8\.5"/);
  assert.equal(reversed.require.php, '^8.5');
});

test('an app on Laravel 12 or older is told it needs Laravel 13, and is not moved past what it can install', () => {
  assert.equal(laravelBehind({ require: { 'laravel/framework': '^12.0' } }), true);
  assert.equal(laravelBehind({ require: { 'laravel/framework': '^12.0|^13.0' } }), true);
  assert.equal(laravelBehind({ require: { 'laravel/framework': '^13.0' } }), false);
  assert.equal(laravelBehind({ require: {} }), false);
  // An upper bound that stops before 13 can't install it either.
  for (const behind of ['<13.0', '<13', '>=11 <13', '<=12.9', '^11.0 <13.0']) assert.equal(laravelBehind({ require: { 'laravel/framework': behind } }), true, behind);
  for (const fine of ['^13.0', '>=13.0', '<14.0', '<=13.4']) assert.equal(laravelBehind({ require: { 'laravel/framework': fine } }), false, fine);
  assert.equal(LARAVEL_MAJOR, 13);

  // Held back, the range is left where Composer can still resolve it.
  const held = { require: { 'nevela/laravel': '^0.37' } };
  assert.deepEqual(repairManifest(held, null), []);
  assert.equal(held.require['nevela/laravel'], '^0.37');
});

test('a new app installs with Bun where it is installed, npm where it isn\'t, and as it was run through pnpm, yarn or bun', () => {
  const has = (...commands) => (command) => commands.includes(command);
  assert.equal(defaultPackageManager(undefined, has('bun', 'pnpm', 'npm')), 'bun');
  assert.equal(defaultPackageManager(undefined, has('pnpm', 'npm')), 'npm', 'pnpm only when asked for, or run through');
  // Through npx: npm is only how it was reached.
  assert.equal(defaultPackageManager('npm/10.8.0 node/v22.4.0 linux x64', has('bun', 'npm')), 'bun');
  assert.equal(defaultPackageManager('pnpm/10.1.0 npm/? node/v22.4.0', has('bun', 'pnpm')), 'pnpm');
  assert.equal(defaultPackageManager('yarn/4.5.0 npm/? node/v22.4.0', has('bun', 'yarn')), 'yarn');
  assert.equal(defaultPackageManager('bun/1.3.5 npm/? node/v24.3.0', has('npm')), 'bun');
});

test('a package\'s own command is run each package manager\'s way', () => {
  assert.equal(runBin('bun', 'expo start'), 'bunx expo start');
  assert.equal(runBin('pnpm', 'expo start'), 'pnpm exec expo start');
  assert.equal(runBin('yarn', 'expo start'), 'yarn expo start');
  assert.equal(runBin('npm', 'expo start'), 'npx expo start');
});

test('the looks the installer offers are the web themes and the phone themes, by the same names', () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const web = fs.readFileSync(path.join(repo, 'apps/web/lib/theme.ts'), 'utf8');
  const webNames = [...web.slice(web.indexOf('export const THEMES'), web.indexOf('} as const;')).matchAll(/^ {2}([a-z]+): \{$/gm)].map((match) => match[1]);
  const phone = fs.readFileSync(path.join(repo, 'packages/shared/themes.ts'), 'utf8');
  const phoneNames = [...phone.slice(phone.indexOf('export const themes')).matchAll(/^ {2}([a-z]+)[:,]/gm)].map((match) => match[1]);
  assert.deepEqual([...Object.keys(THEMES)].sort(), [...webNames].sort());
  for (const name of Object.keys(THEMES)) assert.ok(phoneNames.includes(name), `packages/shared/themes.ts has no "${name}"`);
  // Mono first: what someone who isn't asked gets, and what apps always had.
  assert.equal(Object.keys(THEMES)[0], 'mono');
  const css = fs.readFileSync(path.join(repo, 'apps/web/app/globals.css'), 'utf8');
  for (const name of webNames.filter((name) => name !== 'default')) assert.ok(css.includes(`[data-theme="${name}"] {`), `globals.css has no ${name} block`);

  // Written into the two files a new app reads it from.
  const site = fs.readFileSync(path.join(repo, 'apps/web/lib/site.ts'), 'utf8');
  assert.match(withSiteTheme(site, 'checker'), /^\s*theme: "checker" as ThemeName,$/m);
  assert.match(withPhoneTheme(phone, 'aurola'), /^export const theme: ThemeName = "aurola";$/m);
  assert.throws(() => withSiteTheme('nothing here', 'pulse'));
  assert.equal(choiceProblem('theme', 'neon', THEMES), `--theme must be one of: ${Object.keys(THEMES).join(', ')}. You gave "neon".`);
});
