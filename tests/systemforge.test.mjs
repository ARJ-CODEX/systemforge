import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');

test('formatBytes', () => {
  assert.equal(core.formatBytes(0), '0 B');
  assert.equal(core.formatBytes(1536), '1.5 KB');
  assert.equal(core.formatBytes(5 * 1024 ** 3), '5.0 GB');
  assert.equal(core.formatBytes(-1), '0 B');
});
test('health score bounds and penalties', () => {
  assert.equal(core.healthScore({ cpuPercent: 10, memPercent: 40, diskPercent: 50, failedServices: 0, load1: 0.5, cores: 4 }), 100);
  const bad = core.healthScore({ cpuPercent: 100, memPercent: 100, diskPercent: 100, failedServices: 9, load1: 40, cores: 4 });
  assert.ok(bad >= 0 && bad < 45);
});
test('parseMeminfo and cpu', () => {
  const mem = core.parseMeminfo('MemTotal: 16384000 kB\nMemAvailable: 8192000 kB\nSwapTotal: 2048000 kB\nSwapFree: 1024000 kB\n');
  assert.equal(mem.used, 8192000 * 1024);
  assert.equal(mem.swapUsed, 1024000 * 1024);
  const a = core.parseCpuStat('cpu  100 0 100 800 0 0 0 0 0 0\n');
  const b = core.parseCpuStat('cpu  200 0 200 1600 0 0 0 0 0 0\n');
  assert.equal(Math.round(core.cpuPercent(a, b)), 20);
});
test('parseDf skips pseudo filesystems', () => {
  const rows = core.parseDf('Filesystem 1B-blocks Used Available Use% Mounted on\n/dev/sda1 1000 400 600 40% /\ntmpfs 500 0 500 0% /run\n/dev/sdb1 2000 1500 500 75% /home\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].mount, '/home');
  assert.equal(rows[1].percent, 40);
});
test('parse systemctl units and files', () => {
  const units = core.parseSystemctlUnits('ssh.service loaded active running OpenSSH server\nbad.service loaded failed failed Broken thing\n');
  assert.equal(units.length, 2);
  assert.equal(units[1].active, 'failed');
  assert.equal(core.parseUnitFiles('ssh.service enabled\nbad.service disabled\n')['ssh.service'], 'enabled');
});
test('unit and pid validation rejects hostile input', () => {
  assert.ok(core.validateUnit('ssh.service'));
  assert.ok(core.validateUnit('user@1000.service'));
  for (const bad of ['ssh; rm -rf /.service', '../ssh.service', 'ssh', 'a b.service', '$(reboot).service', ''])
    assert.equal(core.validateUnit(bad), false, bad);
  assert.equal(core.validatePid(1, 999), false);
  assert.equal(core.validatePid(999, 999), false);
  assert.equal(core.validatePid(1234, 999), true);
  assert.equal(core.validatePid(1.5, 999), false);
});
test('desktop entry parse and toggle round-trip', () => {
  const text = '[Desktop Entry]\nName=Demo\nExec=/usr/bin/demo\nHidden=false\n';
  const entry = core.parseDesktopEntry(text);
  assert.equal(entry.Name, 'Demo');
  assert.equal(core.desktopEnabled(entry), true);
  const off = core.setDesktopEnabled(text, false);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(off)), false);
  const on = core.setDesktopEnabled(off, true);
  assert.equal(core.desktopEnabled(core.parseDesktopEntry(on)), true);
  assert.match(on, /X-GNOME-Autostart-enabled=true/);
});
test('cleaner allowlist is strict', () => {
  const home = '/home/demo';
  assert.ok(core.isSafeCleanTarget(home, '/home/demo/.cache/mozilla'));
  assert.ok(core.isSafeCleanTarget(home, '/home/demo/.local/share/Trash/files/x.txt'));
  for (const bad of ['/home/demo', '/home/demo/.cache', '/home/demo/Documents', '/etc/passwd',
    '/home/demo/.cache/../Documents', '/home/demo2/.cache/x', 'relative/path', '/'])
    assert.equal(core.isSafeCleanTarget(home, bad), false, bad);
});
test('parseProcStat with spaces in comm', () => {
  const fields = ['S', ...Array(10).fill('0'), '100', '50', ...Array(8).fill('0'), '250'];
  const stat = core.parseProcStat(`123 (my proc name) ${fields.join(' ')}`);
  assert.equal(stat.cpuTicks, 150);
  assert.equal(stat.rssPages, 250);
});
test('journal usage parse', () => {
  assert.equal(core.parseJournalUsage('Archived and active journals take up 120.5M in the file system.'), Math.round(120.5 * 1024 ** 2));
  assert.equal(core.parseJournalUsage('nothing'), 0);
});
test('static security posture', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.doesNotMatch(main, /shell:\s*true/);
  assert.doesNotMatch(preload, /ipcRenderer\.send|exposeInMainWorld\('ipc/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /lang="en" dir="ltr"/);
});
test('icons and docs exist', () => {
  for (const f of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
    'favicon.ico', 'icon.svg', 'README.md', 'GUIDE.md', 'LICENSE', 'CHANGELOG.md'])
    assert.ok(fs.existsSync(path.join(root, f)), f);
});
test('no non-English UI strings in renderer sources', () => {
  for (const f of ['app.js', 'index.html', 'guide.js']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(text, /[\u0600-\u06FF]/, f);
  }
});
test('stress: parsers handle large inputs', () => {
  const units = Array.from({ length: 5000 }, (_, i) => `svc${i}.service loaded active running Service ${i}`).join('\n');
  const start = Date.now();
  assert.equal(core.parseSystemctlUnits(units).length, 5000);
  assert.ok(Date.now() - start < 1000);
});
