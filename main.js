'use strict';
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const core = require('./core');

const HOME = os.homedir();
const children = new Set();
const plans = new Map();
let win = null;

function scannerPath() {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, 'systemforge-scan');
  if (packaged && fs.existsSync(packaged)) return packaged;
  const local = path.join(__dirname, 'bin', 'systemforge-scan');
  return fs.existsSync(local) ? local : null;
}
function run(cmd, args, timeoutMs = 20000) {
  return new Promise(resolve => {
    let out = '', err = '', done = false;
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ code: -1, out, err: String(e) }); }
    children.add(child);
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', d => { if (out.length < 4_000_000) out += d; });
    child.stderr.on('data', d => { if (err.length < 200_000) err += d; });
    child.on('error', e => finish(-1, String(e)));
    child.on('close', code => finish(code == null ? -1 : code));
    function finish(code, e) {
      if (done) return; done = true;
      clearTimeout(timer); children.delete(child);
      resolve({ code, out, err: e || err });
    }
  });
}
async function readText(p) { try { return await fsp.readFile(p, 'utf8'); } catch { return ''; } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function snapshot() {
  const cpuA = core.parseCpuStat(await readText('/proc/stat'));
  await sleep(220);
  const cpuB = core.parseCpuStat(await readText('/proc/stat'));
  const mem = core.parseMeminfo(await readText('/proc/meminfo'));
  const df = await run('df', ['-P', '-B1']);
  const disks = core.parseDf(df.out);
  const rootDisk = disks.find(d => d.mount === '/') || disks[0] || { percent: 0 };
  let batteryPercent = null, charging = false;
  try {
    for (const name of await fsp.readdir('/sys/class/power_supply')) {
      const base = `/sys/class/power_supply/${name}`;
      const type = (await readText(`${base}/type`)).trim();
      if (type !== 'Battery') continue;
      batteryPercent = Number((await readText(`${base}/capacity`)).trim()) || null;
      charging = /Charging|Full/.test(await readText(`${base}/status`));
    }
  } catch {}
  let tempC = null;
  try {
    for (const name of await fsp.readdir('/sys/class/thermal')) {
      if (!name.startsWith('thermal_zone')) continue;
      const v = Number((await readText(`/sys/class/thermal/${name}/temp`)).trim());
      if (v > 0) tempC = Math.max(tempC || 0, Math.round(v / 100) / 10);
    }
  } catch {}
  const failed = await run('systemctl', ['--failed', '--no-legend', '--plain'], 8000);
  const failedCount = failed.out.split('\n').filter(l => l.includes('.service')).length;
  const osRelease = await readText('/etc/os-release');
  const pretty = (osRelease.match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || 'Linux';
  const data = {
    hostname: os.hostname(), osName: pretty, kernel: os.release(), arch: os.arch(),
    cpuModel: (os.cpus()[0] || {}).model || 'CPU', cores: os.cpus().length,
    cpuPercent: Math.round(core.cpuPercent(cpuA, cpuB) * 10) / 10,
    memTotal: mem.total, memUsed: mem.used,
    memPercent: mem.total ? Math.round(1000 * mem.used / mem.total) / 10 : 0,
    swapTotal: mem.swapTotal, swapUsed: mem.swapUsed,
    load: os.loadavg(), uptimeSec: Math.floor(os.uptime()),
    disks, diskPercent: rootDisk.percent, batteryPercent, charging, tempC,
    failedServices: failedCount, home: HOME, user: os.userInfo().username,
  };
  data.health = core.healthScore({ ...data, load1: data.load[0] });
  return data;
}

async function dirSizes(paths) {
  const bin = scannerPath();
  if (bin && paths.length) {
    const r = await run(bin, ['sizes', ...paths], 120000);
    if (r.code === 0) {
      const rows = r.out.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      if (rows.length) return rows;
    }
  }
  // Node fallback: bounded walk, symlinks never followed.
  const rows = [];
  for (const p of paths) rows.push({ path: p, ...(await nodeSize(p)) });
  return rows;
}
async function nodeSize(root) {
  let bytes = 0, files = 0, guard = 0;
  const stack = [root];
  while (stack.length && guard++ < 500000) {
    const dir = stack.pop();
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
    catch {
      try { const st = await fsp.lstat(dir); if (st.isFile()) { bytes += st.size; files++; } } catch {}
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) { try { bytes += (await fsp.lstat(full)).size; files++; } catch {} }
    }
  }
  return { bytes, files };
}

async function cleanerScan() {
  const cacheDir = path.join(HOME, '.cache');
  let cacheItems = [];
  try {
    const names = (await fsp.readdir(cacheDir, { withFileTypes: true }))
      .filter(e => !e.isSymbolicLink()).map(e => path.join(cacheDir, e.name));
    cacheItems = core.sortBySizeDesc(await dirSizes(names))
      .filter(r => r.bytes > 0)
      .map(r => ({ id: r.path, label: path.basename(r.path), path: r.path, bytes: r.bytes, files: r.files, kind: 'path' }));
  } catch {}
  const thumb = cacheItems.filter(i => /thumbnail/i.test(i.label));
  const cache = cacheItems.filter(i => !/thumbnail/i.test(i.label));
  const trashDirs = [path.join(HOME, '.local/share/Trash/files'), path.join(HOME, '.local/share/Trash/info')];
  let trashItems = [];
  for (const d of trashDirs) {
    try {
      const names = (await fsp.readdir(d)).map(n => path.join(d, n));
      trashItems.push(...(await dirSizes(names)).map(r => ({
        id: r.path, label: path.basename(r.path), path: r.path, bytes: r.bytes, files: r.files, kind: 'path' })));
    } catch {}
  }
  const journal = await run('journalctl', ['--user', '--disk-usage'], 8000);
  const journalBytes = core.parseJournalUsage(journal.out);
  const aptSizes = await dirSizes(['/var/cache/apt/archives']);
  const categories = [
    { id: 'cache', title: 'Application cache', description: 'Per-application cache folders in your home. Apps rebuild these as needed.', items: cache },
    { id: 'thumbnails', title: 'Thumbnail cache', description: 'Preview images for files and photos. They are regenerated on demand.', items: thumb },
    { id: 'trash', title: 'Trash', description: 'Files already in the trash. Emptying is permanent.', items: core.sortBySizeDesc(trashItems) },
    { id: 'journal', title: 'User journal', description: 'System log for your user session. Vacuum keeps the last 7 days.',
      items: journalBytes ? [{ id: 'journal-vacuum', label: 'Vacuum journal (keep 7 days)', bytes: journalBytes, files: 0, kind: 'journal' }] : [] },
    { id: 'apt', title: 'Package cache', description: 'Downloaded package files. Cleaning needs administrator approval.',
      items: aptSizes[0] && aptSizes[0].bytes ? [{ id: 'apt-clean', label: 'Clean package cache', bytes: aptSizes[0].bytes, files: aptSizes[0].files, kind: 'apt' }] : [] },
  ];
  for (const c of categories) c.bytes = c.items.reduce((a, i) => a + i.bytes, 0);
  return categories;
}

function makePlan(items) {
  const id = crypto.randomBytes(16).toString('hex');
  plans.set(id, { items, expires: Date.now() + 5 * 60 * 1000 });
  return id;
}
async function executePlan(planId) {
  const plan = plans.get(planId);
  plans.delete(planId);
  if (!plan || plan.expires < Date.now()) throw new Error('This cleaning plan expired. Scan again.');
  let freed = 0; const results = [];
  for (const item of plan.items) {
    try {
      if (item.kind === 'path') {
        if (!core.isSafeCleanTarget(HOME, item.path)) throw new Error('Blocked unsafe path');
        const st = await fsp.lstat(item.path);
        if (st.isSymbolicLink()) throw new Error('Refused symbolic link');
        await fsp.rm(item.path, { recursive: true, force: true });
      } else if (item.kind === 'journal') {
        const r = await run('journalctl', ['--user', '--vacuum-time=7d'], 60000);
        if (r.code !== 0) throw new Error(r.err.trim() || 'Journal vacuum failed');
      } else if (item.kind === 'apt') {
        const r = await run('pkexec', ['apt-get', 'clean'], 120000);
        if (r.code !== 0) throw new Error('Administrator approval was cancelled or cleaning failed');
      } else throw new Error('Unknown item');
      freed += item.bytes || 0;
      results.push({ label: item.label, ok: true });
    } catch (e) { results.push({ label: item.label, ok: false, error: String(e.message || e) }); }
  }
  return { freed, results };
}

async function diskScan() {
  let names = [];
  try {
    names = (await fsp.readdir(HOME, { withFileTypes: true }))
      .filter(e => !e.isSymbolicLink()).map(e => path.join(HOME, e.name));
  } catch {}
  const folders = core.sortBySizeDesc(await dirSizes(names)).slice(0, 30)
    .map(r => ({ ...r, label: path.basename(r.path) }));
  let largest = [];
  const bin = scannerPath();
  if (bin) {
    const r = await run(bin, ['largest', HOME, '25'], 120000);
    if (r.code === 0) largest = r.out.trim().split('\n').filter(Boolean)
      .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  return { folders, largest, engine: bin ? 'Rust scanner' : 'Node fallback' };
}

async function services(scope) {
  const base = scope === 'user' ? ['--user'] : [];
  const [units, files] = await Promise.all([
    run('systemctl', [...base, 'list-units', '--type=service', '--all', '--no-legend', '--plain'], 15000),
    run('systemctl', [...base, 'list-unit-files', '--type=service', '--no-legend', '--plain'], 15000),
  ]);
  const states = core.parseUnitFiles(files.out);
  return core.parseSystemctlUnits(units.out)
    .map(u => ({ ...u, enabled: states[u.unit] || 'unknown', scope }))
    .sort((a, b) => (a.active === 'failed' ? 0 : 1) - (b.active === 'failed' ? 0 : 1) || a.unit.localeCompare(b.unit));
}
async function serviceAction(scope, unit, action) {
  if (!core.validateUnit(unit)) throw new Error('Invalid service name');
  if (!['start', 'stop', 'restart', 'enable', 'disable'].includes(action)) throw new Error('Invalid action');
  const args = scope === 'user' ? ['--user', action, unit] : [action, unit];
  const r = scope === 'user'
    ? await run('systemctl', args, 60000)
    : await run('pkexec', ['systemctl', ...args], 120000);
  if (r.code !== 0) throw new Error((r.err || '').trim().split('\n').slice(-2).join(' ') || 'Service action failed');
  return { ok: true };
}

async function startupList() {
  const dirs = [
    { dir: path.join(HOME, '.config/autostart'), scope: 'user' },
    { dir: '/etc/xdg/autostart', scope: 'system' },
  ];
  const seen = new Map();
  for (const { dir, scope } of dirs) {
    let names = [];
    try { names = await fsp.readdir(dir); } catch { continue; }
    for (const name of names.filter(n => n.endsWith('.desktop'))) {
      if (seen.has(name)) continue;
      const text = await readText(path.join(dir, name));
      const entry = core.parseDesktopEntry(text);
      seen.set(name, {
        file: name, scope, name: entry.Name || name.replace(/\.desktop$/, ''),
        exec: entry.Exec || '', comment: entry.Comment || '',
        enabled: core.desktopEnabled(entry),
      });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
async function startupToggle(file, enabled) {
  if (!/^[A-Za-z0-9._-]+\.desktop$/.test(file)) throw new Error('Invalid startup file');
  const userDir = path.join(HOME, '.config/autostart');
  await fsp.mkdir(userDir, { recursive: true });
  const target = path.join(userDir, file);
  let text = await readText(target);
  if (!text) text = await readText(path.join('/etc/xdg/autostart', file));
  if (!text) throw new Error('Startup entry not found');
  const st = await fsp.lstat(target).catch(() => null);
  if (st && st.isSymbolicLink()) throw new Error('Refused symbolic link');
  await fsp.writeFile(target, core.setDesktopEnabled(text, !!enabled), 'utf8');
  return { ok: true };
}

async function processes() {
  const pageSize = 4096, ticks = 100;
  const uptime = Number((await readText('/proc/uptime')).split(' ')[0]) || 0;
  const rows = [];
  let pids = [];
  try { pids = (await fsp.readdir('/proc')).filter(n => /^\d+$/.test(n)); } catch {}
  for (const pidText of pids) {
    const pid = Number(pidText);
    try {
      const [statText, status, cmdline] = await Promise.all([
        readText(`/proc/${pid}/stat`), readText(`/proc/${pid}/status`), readText(`/proc/${pid}/cmdline`),
      ]);
      const stat = core.parseProcStat(statText);
      if (!stat) continue;
      const name = (status.match(/^Name:\s*(.+)$/m) || [])[1] || '';
      const uid = Number((status.match(/^Uid:\s*(\d+)/m) || [])[1]);
      const startTicks = Number(statText.slice(statText.lastIndexOf(')') + 2).trim().split(/\s+/)[19]) || 0;
      const ageSec = Math.max(1, uptime - startTicks / ticks);
      rows.push({
        pid, name, uid, state: stat.state,
        cpuPercent: Math.round(1000 * (stat.cpuTicks / ticks) / ageSec) / 10,
        rss: stat.rssPages * pageSize,
        command: cmdline.replace(/\0/g, ' ').trim().slice(0, 240) || name,
        mine: uid === process.getuid(),
      });
    } catch {}
  }
  return rows.sort((a, b) => b.cpuPercent - a.cpuPercent || b.rss - a.rss).slice(0, 120);
}

async function packages() {
  const [dpkg, upgradable, snap, flatpak] = await Promise.all([
    run('dpkg-query', ['-W', '-f=${Package}\n'], 30000),
    run('apt', ['list', '--upgradable'], 60000),
    run('snap', ['list'], 30000),
    run('flatpak', ['list', '--app'], 30000),
  ]);
  return {
    deb: dpkg.code === 0 ? dpkg.out.trim().split('\n').filter(Boolean).length : null,
    upgradable: upgradable.code === 0
      ? upgradable.out.split('\n').filter(l => l.includes('/')).map(l => l.split('/')[0]).slice(0, 100) : [],
    snap: snap.code === 0 ? Math.max(0, snap.out.trim().split('\n').filter(Boolean).length - 1) : null,
    flatpak: flatpak.code === 0 ? flatpak.out.trim().split('\n').filter(Boolean).length : null,
  };
}

function guard(event) {
  const frame = event.senderFrame;
  if (!frame || !String(frame.url || '').startsWith('file://')) throw new Error('Blocked sender');
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => { guard(event); return fn(payload || {}); });
}
handle('sf:snapshot', () => snapshot());
handle('sf:cleaner-scan', () => cleanerScan());
handle('sf:cleaner-plan', ({ items }) => {
  if (!Array.isArray(items) || !items.length || items.length > 500) throw new Error('Select at least one item');
  const clean = items.map(i => ({
    kind: String(i.kind), label: String(i.label).slice(0, 200),
    path: i.path ? String(i.path) : undefined, bytes: Number(i.bytes) || 0,
  }));
  for (const i of clean) {
    if (i.kind === 'path' && !core.isSafeCleanTarget(HOME, i.path)) throw new Error('Blocked unsafe path');
    if (!['path', 'journal', 'apt'].includes(i.kind)) throw new Error('Invalid item');
  }
  return { planId: makePlan(clean), bytes: clean.reduce((a, i) => a + i.bytes, 0), count: clean.length };
});
handle('sf:cleaner-execute', ({ planId }) => executePlan(String(planId)));
handle('sf:disk-scan', () => diskScan());
handle('sf:services', ({ scope }) => services(scope === 'user' ? 'user' : 'system'));
handle('sf:service-action', ({ scope, unit, action }) =>
  serviceAction(scope === 'user' ? 'user' : 'system', String(unit), String(action)));
handle('sf:startup', () => startupList());
handle('sf:startup-toggle', ({ file, enabled }) => startupToggle(String(file), !!enabled));
handle('sf:processes', () => processes());
handle('sf:process-kill', async ({ pid }) => {
  pid = Number(pid);
  if (!core.validatePid(pid, process.pid)) throw new Error('Invalid process');
  const status = await readText(`/proc/${pid}/status`);
  const uid = Number((status.match(/^Uid:\s*(\d+)/m) || [])[1]);
  if (uid !== process.getuid()) throw new Error('Only your own processes can be ended here');
  process.kill(pid, 'SIGTERM');
  return { ok: true };
});
handle('sf:logs', async () => {
  const r = await run('journalctl', ['--user', '-p', 'warning', '-n', '120', '--no-pager', '-o', 'short-iso'], 20000);
  return { lines: r.out.trim().split('\n').filter(Boolean).slice(-120), error: r.code === 0 ? '' : 'User journal is not available on this system.' };
});
handle('sf:packages', () => packages());
handle('sf:open-home', async () => { await shell.openPath(HOME); return { ok: true }; });

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 860, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'SystemForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  if (process.argv.includes('--smoke')) {
    win.webContents.once('did-finish-load', async () => {
      const js = code => win.webContents.executeJavaScript(code);
      const waitFor = async (expr, timeout = 60000) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
          if (await js(`!!(${expr})`)) return true;
          await sleep(400);
        }
        return false;
      };
      try {
        await waitFor(`document.querySelector('#healthScore')`);
        await sleep(900);
        const shot = await win.webContents.capturePage();
        await fsp.writeFile(path.join(app.isPackaged ? os.tmpdir() : path.join(__dirname, 'docs'), 'screenshot.png'), shot.toPNG()).catch(() => {});
        const probe = await js(
          `({title:document.title, health:document.querySelector('#healthScore')?.textContent,
            overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,
            views:document.querySelectorAll('.nav-item').length})`);
        console.log('SMOKE ' + JSON.stringify(probe));
        if (process.env.SF_SIMULATE === '1') {
          const results = {};
          const clickView = async view => {
            await js(`document.querySelector('[data-view="${view}"]').click()`);
            await sleep(600);
          };
          // Cleaner: select seeded cache item, confirm, verify removal happens via rescan.
          await clickView('cleaner');
          results.cleanerLoaded = await waitFor(`document.querySelector('#cleanBtn')`);
          results.cleanerItems = await js(`document.querySelectorAll('#content .item').length`);
          await js(`[...document.querySelectorAll('#content input[type=checkbox]')]
            .filter(cb => cb.closest('.item').textContent.includes('seedcache'))
            .forEach(cb => { cb.checked = true; cb.dispatchEvent(new Event('change')); })`);
          await js(`document.querySelector('#cleanBtn').click()`);
          results.confirmShown = await waitFor(`document.querySelector('#mOk')`, 10000);
          await js(`document.querySelector('#mOk').click()`);
          await sleep(2500);
          results.seedRemoved = !fs.existsSync(path.join(HOME, '.cache', 'seedcache'));
          results.toast = await js(`document.querySelector('#toast').textContent`);
          // Disk
          await clickView('disk');
          results.diskLoaded = await waitFor(`document.body.textContent.includes('Largest files')`, 90000);
          // Services + filter
          await clickView('services');
          results.servicesLoaded = await waitFor(`document.querySelector('#svcBody table, #svcBody .empty')`, 30000);
          await js(`{const s=document.querySelector('#svcSearch'); s.value='ssh'; s.dispatchEvent(new Event('input'));}`);
          await sleep(500);
          results.serviceRows = await js(`document.querySelectorAll('#svcBody tbody tr').length`);
          // Startup toggle seeded entry off then verify file
          await clickView('startup');
          results.startupLoaded = await waitFor(`document.querySelector('[data-file="seedapp.desktop"]')`, 15000);
          await js(`document.querySelector('[data-file="seedapp.desktop"]').click()`);
          await waitFor(`document.querySelector('#mOk')`, 10000);
          await js(`document.querySelector('#mOk').click()`);
          await sleep(1200);
          results.startupDisabled = /Hidden=true/.test(
            await readText(path.join(HOME, '.config/autostart/seedapp.desktop')));
          // Processes + filter
          await clickView('processes');
          results.processesLoaded = await waitFor(`document.querySelector('#procBody table')`, 30000);
          results.processRows = await js(`document.querySelectorAll('#procBody tbody tr').length`);
          // Logs/packages (apt list can be slow)
          await clickView('logs');
          results.logsLoaded = await waitFor(`document.body.textContent.includes('Installed packages')`, 90000);
          // Guide + support + back to overview, rapid switching stress
          for (const v of ['guide', 'support', 'overview', 'cleaner', 'overview']) await clickView(v);
          results.finalHealth = await waitFor(`document.querySelector('#healthScore')`, 30000);
          results.overflow = await js(
            `document.documentElement.scrollWidth>document.documentElement.clientWidth`);
          const shot2 = await win.webContents.capturePage();
          await fsp.writeFile(path.join(app.isPackaged ? os.tmpdir() : path.join(__dirname, 'docs'), 'screenshot-simulate.png'), shot2.toPNG()).catch(() => {});
          console.log('SIMULATE ' + JSON.stringify(results));
        }
      } catch (e) { console.error('SMOKE-FAIL ' + e.message); }
      app.quit();
    });
  }
}
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { for (const c of children) { try { c.kill('SIGTERM'); } catch {} } });
}
