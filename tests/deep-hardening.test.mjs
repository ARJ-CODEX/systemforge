import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { killChildrenAndWait } = require('../back-law.js');
const root = path.join(import.meta.dirname, '..');

/* Deep local hardening (2026-12-24, self bug-hunt before reviewer):
   each test pins a bug verified against the real source/execution
   before the fix. Electron-main behaviour that cannot run headless
   here is asserted statically and labelled as such. */

test('docs screenshots: real non-zero PNGs, README links the overview', () => {
  for (const name of ['screenshot.png', 'screenshot-simulate.png']) {
    const buf = fs.readFileSync(path.join(root, 'docs', name));
    assert.ok(buf.length > 10000, `${name} is ${buf.length} bytes, not zero/tiny`);
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${name} PNG magic`);
    const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
    assert.ok(width >= 800 && height >= 500, `${name} dimensions ${width}x${height}`);
  }
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /!\[SystemForge overview\]\(docs\/screenshot\.png\)/);
  // Smoke capture can never truncate the docs screenshot again.
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /async function writeScreenshot/);
  assert.match(main, /png\.length > 1000/);
  assert.match(main, /fsp\.rename\(tmp, target\)/);
});

test('cleaner allowlist: null bytes, relative home, oversized paths refused', () => {
  assert.equal(core.isSafeCleanTarget('/home/demo', '/home/demo/.cache/x\0y'), false);
  assert.equal(core.isSafeCleanTarget('relative/home', '/home/demo/.cache/x'), false);
  assert.equal(core.isSafeCleanTarget('/home/demo', '/home/demo/.cache/' + 'a'.repeat(5000)), false);
  assert.equal(core.isSafeCleanTarget('/home/demo', '/home/demo/.cache/app'), true);
});

test('cleaner plan overlap: ancestor/descendant and duplicates detected', () => {
  assert.equal(core.hasOverlappingPaths(
    ['/home/demo/.cache/a', '/home/demo/.cache/a/b']), true);
  assert.equal(core.hasOverlappingPaths(
    ['/home/demo/.cache/a', '/home/demo/.cache/a-b', '/home/demo/.cache/a/c']), true,
    'non-adjacent ancestor still detected');
  assert.equal(core.hasOverlappingPaths(
    ['/home/demo/.cache/a', '/home/demo/.cache/a-b', '/home/demo/.cache/b']), false);
  assert.equal(core.hasOverlappingPaths(['/home/demo/.cache/a', '/home/demo/.cache/a']), true);
  assert.equal(core.hasOverlappingPaths([]), false);
});

test('parsers: corrupt df/journal/meminfo never yield absurd numbers', () => {
  const rows = core.parseDf(
    'Filesystem 1B-blocks Used Available Use% Mounted on\n' +
    '/dev/sda -100 -50 -10 x% /\n/dev/sdb 100 250 0 250% /home\n' +
    '/dev/sdc NaN 1 1 1% /data\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].percent, 100, 'percent clamped to 100');
  assert.equal(core.parseJournalUsage('take up 999999999999T'), 16 * 1024 ** 4);
  assert.ok(Number.isFinite(core.parseJournalUsage('take up 1.5G')));
  const mem = core.parseMeminfo('MemTotal: ' + '9'.repeat(400) + ' kB\n');
  assert.ok(Number.isFinite(mem.total) && Number.isFinite(mem.used));
});

test('back-law: signal-killed child does not stall cleanup (real spawn)', async () => {
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'],
    { detached: true, stdio: 'ignore' });
  const children = new Set([child]);
  await new Promise(r => setTimeout(r, 200));
  process.kill(-child.pid, 'SIGKILL');
  await new Promise(r => child.once('exit', r));
  assert.equal(child.exitCode, null, 'signal death leaves exitCode null');
  assert.equal(child.signalCode, 'SIGKILL');
  const start = Date.now();
  await killChildrenAndWait(children, { termMs: 4000, killMs: 4000 });
  assert.ok(Date.now() - start < 1500,
    'already-exited child must not wait out both cleanup timeouts');
  assert.equal(children.size, 0);
});

test('scanner binary: non-UTF-8 path does not panic (real spawn)', () => {
  const bin = path.join(root, 'bin', 'systemforge-scan');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-nonutf8-'));
  try {
    const bad = Buffer.concat([Buffer.from(dir + '/'), Buffer.from([0x62, 0x61, 0x64, 0x2d, 0xff])]);
    fs.mkdirSync(bad);
    fs.writeFileSync(Buffer.concat([bad, Buffer.from('/a.bin')]), Buffer.alloc(42));
    /* Node spawn args are strings, so drive the non-UTF-8 argv through
       python3 bytes paths (real spawn of the real binary either way). */
    const r = spawnSync('python3', ['-c',
      'import os,subprocess,sys;' +
      'bad=os.path.join(os.fsencode(sys.argv[2]), b"bad-\\xff");' +
      'r=subprocess.run([os.fsencode(sys.argv[1]), b"sizes", bad], capture_output=True);' +
      'sys.stdout.buffer.write(r.stdout); sys.stderr.buffer.write(r.stderr);' +
      'sys.exit(r.returncode)', bin, dir]);
    assert.equal(r.status, 0, String(r.stderr));
    const row = JSON.parse(r.stdout.toString('utf8').trim());
    assert.equal(row.bytes, 42);
    assert.equal(row.files, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const rust = fs.readFileSync(path.join(root, 'rust/src/main.rs'), 'utf8');
  assert.match(rust, /args_os\(\)/);
  assert.doesNotMatch(rust, /env::args\(\)/);
});

test('main guards (static): exact IPC sender, unknown states, honest freed', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /event\.sender !== win\.webContents/);
  assert.match(main, /frame !== win\.webContents\.mainFrame/);
  assert.match(main, /frame\.url !== indexUrl/);
  assert.match(main, /guardSender: guard/);
  assert.match(main, /will-redirect/);
  // Unknown is null, never a false 0.
  assert.match(main, /diskPercent: rootDisk \? rootDisk\.percent : null/);
  assert.match(main, /upgradableTotal: upgradableKnown \? upgradableAll\.length : null/);
  assert.match(main, /largestError/);
  // Freed accounting: journal/apt sizes are not counted as freed.
  assert.match(main, /if \(item\.kind === 'path'\) freed \+=/);
  assert.match(main, /freedPartial = true/);
  // Plan overlap + bounded payloads.
  assert.match(main, /hasOverlappingPaths/);
  assert.match(main, /\^\[0-9a-f\]\{32\}\$/);
  // Startup: symlink ancestors refused before mkdir; list capped+reported.
  assert.match(main, /Refused symbolic link in autostart path/);
  assert.ok(main.indexOf("for (const ancestor of") <
    main.indexOf('await fsp.mkdir(userDir'), 'ancestor check precedes mkdir');
  assert.match(main, /rows: rows\.slice\(0, 500\)/);
  // Cleaner/disk list caps are reported, never silent.
  assert.match(main, /c\.totalItems = c\.items\.length/);
  assert.match(main, /foldersInputTruncated: inputTruncated/);
  // Service enable/disable read-back.
  assert.match(main, /is-enabled/);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /worker-src 'none'/);
  assert.match(html, /aria-expanded="false"/);
});

test('renderer guards (static): stale views, modal trap, dirty selection', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(app, /openHome.*current === 'processes'/,
    'open-home error toast copy-paste bug is gone');
  assert.match(app, /if \(current !== 'cleaner'\) return;/);
  assert.match(app, /if \(current === 'services'\) viewServices\(\)/);
  assert.match(app, /if \(current === 'startup'\) viewStartup\(\)/);
  assert.match(app, /loadInFlight/);
  assert.match(app, /e\.key === 'Tab'/, 'modal focus trap');
  assert.match(app, /modal-back.*done\(false\)/s, 'backdrop click cancels modal');
  assert.match(app, /data-cat\]:checked/, 'cleaner selection reported dirty');
  assert.match(app, /setDrawer\(false\)/, 'Escape closes drawer');
  assert.match(app, /largestError/);
  assert.match(app, /Could not check package lists/);
  const stub = fs.readFileSync(path.join(root, 'tools/ui-stub-preload.js'), 'utf8');
  assert.match(stub, /startup: async \(\) => \(\{ total:/, 'stub matches startup shape');
});

test('fresh checkout: gitignore covers release artefacts, lockfiles in sync', () => {
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n');
  for (const entry of ['release/', '*.AppImage', '*.deb', '*.rpm', '*.tmp-*',
    'node_modules/', 'dist/', 'rust/target/', '.env', '*.pem'])
    assert.ok(ignore.includes(entry), entry);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
  const cargoLock = fs.readFileSync(path.join(root, 'rust/Cargo.lock'), 'utf8');
  assert.match(cargoLock, /name = "systemforge-scan"/);
});
