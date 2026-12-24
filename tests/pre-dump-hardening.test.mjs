import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { runChild } = require('../run-child.js');
const root = path.join(import.meta.dirname, '..');

/* Pre-dump adversarial hardening (2026-12-23): every test below pins a bug
   verified against the real source/execution before the fix. Electron-main
   behaviour that cannot run headless here is asserted statically and
   labelled as such; process/scanner behaviour uses real spawns. */

test('unit validation: leading-dash option injection is refused', () => {
  for (const bad of ['--force.service', '-x.service', '@.service', ':.service', '.service'])
    assert.equal(core.validateUnit(bad), false, bad);
  assert.equal(core.validateUnit('ssh.service'), true);
  assert.equal(core.validateUnit('user@1000.service'), true);
  assert.equal(core.validateUnit('getty@tty1.service'), true);
});

test('desktop toggle: CRLF, duplicates, other sections, missing section', () => {
  const crlf = '[Desktop Entry]\r\nName=X\r\n';
  const offCrlf = core.setDesktopEnabled(crlf, false);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(offCrlf)), false);
  assert.match(offCrlf, /Hidden=true\r\n/);

  const dup = '[Desktop Entry]\nHidden=false\nHidden=true\nName=X\n';
  const on = core.setDesktopEnabled(dup, true);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(on)), true);
  assert.equal((on.match(/^Hidden=/gm) || []).length, 1, 'duplicate Hidden keys removed');

  const other = '[Desktop Action a]\nHidden=false\n[Desktop Entry]\nName=X\n';
  const offOther = core.setDesktopEnabled(other, false);
  assert.match(offOther, /\[Desktop Action a\]\nHidden=false/, 'other section untouched');
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(offOther)), false);

  const noSection = 'Name=X\n';
  const offNone = core.setDesktopEnabled(noSection, false);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(offNone)), false,
    'missing section is created instead of a silent no-op false success');

  assert.equal(core.desktopEnabled({ Hidden: 'True' }), false);
  assert.equal(core.desktopEnabled({ 'X-GNOME-Autostart-enabled': 'False' }), false);
  // Neighbour: ordinary round-trip still works.
  const plain = '[Desktop Entry]\nName=Demo\nExec=/usr/bin/demo\nHidden=false\n';
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(core.setDesktopEnabled(plain, false))), false);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(core.setDesktopEnabled(plain, true))), true);
});

test('cleaner allowlist: trash containers themselves are never targets', () => {
  const home = '/home/demo';
  for (const bad of ['/home/demo/.local/share/Trash', '/home/demo/.local/share/Trash/files',
    '/home/demo/.local/share/Trash/info'])
    assert.equal(core.isSafeCleanTarget(home, bad), false, bad);
  assert.equal(core.isSafeCleanTarget(home, '/home/demo/.local/share/Trash/files/x.txt'), true);
  assert.equal(core.isSafeCleanTarget(home, '/home/demo/.local/share/Trash/info/x.trashinfo'), true);
  assert.equal(core.isSafeCleanTarget(home, '/home/demo/.cache/app'), true);
});

test('parsers: corrupt cpu/proc input yields finite numbers, never NaN', () => {
  assert.equal(core.parseCpuStat('cpu  a b c d\n'), null);
  assert.equal(core.cpuPercent({ idle: 0, total: 10 }, { idle: NaN, total: 20 }), 0);
  assert.ok(Number.isFinite(core.cpuPercent(
    core.parseCpuStat('cpu  100 0 100 800 0 0 0 0 0 0\n'),
    core.parseCpuStat('cpu  200 0 200 1600 0 0 0 0 0 0\n'))));
  const stat = core.parseProcStat('1 (x) S 1');
  assert.ok(Number.isFinite(stat.cpuTicks) && Number.isFinite(stat.rssPages));
  assert.ok(Number.isFinite(core.healthScore({
    cpuPercent: NaN, memPercent: Infinity, diskPercent: NaN,
    failedServices: null, load1: NaN, cores: 0 })));
});

test('spawn: UTF-8 split across pipe chunks is preserved (real spawn)', async () => {
  const r = await runChild(process.execPath, ['-e',
    'process.stdout.write(Buffer.from([0xC3]));' +
    'setTimeout(() => process.stdout.write(Buffer.from([0xA9, 0x0A])), 150);'],
    { timeoutMs: 5000 });
  assert.equal(r.code, 0);
  assert.equal(r.out, 'é\n');
});

test('spawn: missing binary settles with an honest error (real spawn)', async () => {
  const r = await runChild('/nonexistent/systemforge-binary-xyz', [], { timeoutMs: 5000 });
  assert.equal(r.code, -1);
  assert.match(r.err, /ENOENT/);
});

test('scanner binary: proc/sys folders counted, symlink root refused, truncated flag present', () => {
  const bin = path.join(root, 'bin', 'systemforge-scan');
  assert.ok(fs.existsSync(bin), 'bundled scanner exists');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-hardening-'));
  try {
    for (const name of ['proc', 'sys', 'dev', 'normal']) {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, 'a.bin'), Buffer.alloc(10));
    }
    fs.mkdirSync(path.join(dir, 'real'));
    fs.writeFileSync(path.join(dir, 'real', 'b.bin'), Buffer.alloc(7));
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'linkdir'));
    const sizes = spawnSync(bin, ['sizes', dir, path.join(dir, 'linkdir')], { encoding: 'utf8' });
    assert.equal(sizes.status, 0, sizes.stderr);
    const rows = sizes.stdout.trim().split('\n').map(l => JSON.parse(l));
    assert.equal(rows[0].bytes, 47, 'proc/sys/dev/normal/real all counted');
    assert.equal(rows[0].files, 5);
    assert.equal(rows[0].truncated, false);
    assert.deepEqual(
      { bytes: rows[1].bytes, files: rows[1].files }, { bytes: 0, files: 0 },
      'symlinked root is never followed');
    const largest = spawnSync(bin, ['largest', dir, '3'], { encoding: 'utf8' });
    assert.equal(largest.status, 0, largest.stderr);
    const top = largest.stdout.trim().split('\n').map(l => JSON.parse(l));
    assert.equal(top[0].bytes, 10);
    assert.ok(top.every(r => r.truncated === false));
    assert.ok(!top.some(r => r.path.includes('linkdir')), 'no paths through the symlink');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main guards (static: Electron main cannot run headless here)', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  // Duplicate plan items deduped; renderer bytes clamped finite.
  assert.match(main, /seen\.has\(key\)/);
  assert.match(main, /Number\.isFinite\(bytes\)/);
  assert.match(main, /16 \* 1024 \*\* 4/);
  // Plans pruned and capped.
  assert.match(main, /plans\.size >= 20/);
  // Partial scanner output falls back instead of dropping folders.
  assert.match(main, /rows\.length === paths\.length/);
  // systemctl failure is an error/unknown, never a false empty/healthy.
  assert.match(main, /units\.code !== 0/);
  assert.match(main, /failed\.code === 0/);
  // shell.openPath error string honoured.
  assert.match(main, /const err = await shell\.openPath\(HOME\);\s*\n\s*if \(err\) throw/);
  // Permission + webview denial.
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /will-attach-webview/);
  // PID-reuse guard on process end.
  assert.match(main, /nowTicks !== Number\(startTicks\)/);
  // Battery 0% is a real reading; out-of-range capacity is unknown.
  assert.match(main, /capacity >= 0 && capacity <= 100/);
});

test('renderer guards (static): modal reentry, stale views, safe storage', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /if \(modalOpen\) return Promise\.resolve\(false\)/);
  assert.match(app, /previouslyFocused\.focus/);
  assert.match(app, /viewServices\.generation/);
  assert.match(app, /current === 'overview'/);
  assert.match(app, /storageGet\('systemforge\.reduceMotion'\)/);
  assert.match(app, /data-start="\$\{r\.startTicks\}"/);
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  assert.match(css, /#drawer\{[^}]*overflow-y:auto/);
  assert.doesNotMatch(css, /touch-action:\s*none/);
  assert.doesNotMatch(css, /backdrop-filter/);
});

test('fresh checkout: .gitignore covers build output and secrets', () => {
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  for (const entry of ['node_modules/', 'dist/', '.build-tmp/', 'rust/target/',
    '.env', '*.pem', '*.key'])
    assert.ok(ignore.split('\n').includes(entry), entry);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.equal(lock.version, pkg.version, 'lockfile in sync for npm ci');
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
});
