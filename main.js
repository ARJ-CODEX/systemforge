'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { installBackLaw, killChildrenAndWait, waitUntil } = require('./back-law');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runChild, killChildTree } = require('./run-child');
const { JobClaim } = require('./job-claim');
const core = require('./core');

const HOME = os.homedir();
const children = new Set();
const plans = new Map();
/* Main-process single-active-job claim: mutating operations (cleaner
   execute, service action, startup toggle, process end) are refused
   while another runs, before any plan token is consumed. */
const jobClaim = new JobClaim();
let win = null;

function scannerPath() {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, 'systemforge-scan');
  if (packaged && fs.existsSync(packaged)) return packaged;
  const local = path.join(__dirname, 'bin', 'systemforge-scan');
  return fs.existsSync(local) ? local : null;
}
function run(cmd, args, timeoutMs = 20000) {
  // Process-group runner: settles after exit even if a grandchild holds
  // the pipes, and timeout/quit kill the whole tree (run-child.js).
  return runChild(cmd, args, { timeoutMs, children, maxOut: 4_000_000, maxErr: 200_000 });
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
  const rootDisk = disks.find(d => d.mount === '/') || disks[0] || null;
  let batteryPercent = null, charging = false;
  try {
    for (const name of await fsp.readdir('/sys/class/power_supply')) {
      const base = `/sys/class/power_supply/${name}`;
      const type = (await readText(`${base}/type`)).trim();
      if (type !== 'Battery') continue;
      const capacity = Number((await readText(`${base}/capacity`)).trim());
      batteryPercent = Number.isFinite(capacity) && capacity >= 0 && capacity <= 100
        ? capacity : null;
      charging = /Charging|Full/.test(await readText(`${base}/status`));
    }
  } catch {}
  let tempC = null;
  try {
    for (const name of await fsp.readdir('/sys/class/thermal')) {
      if (!name.startsWith('thermal_zone')) continue;
      const v = Number((await readText(`/sys/class/thermal/${name}/temp`)).trim());
      const celsius = Math.round(v / 100) / 10;
      if (Number.isFinite(celsius) && celsius > 0 && celsius < 150)
        tempC = Math.max(tempC || 0, celsius);
    }
  } catch {}
  const failed = await run('systemctl', ['--failed', '--no-legend', '--plain'], 8000);
  /* null (unknown), never 0, when systemctl itself failed: reporting
     "all services healthy" without evidence is a false success. */
  const failedCount = failed.code === 0
    ? failed.out.split('\n').filter(l => l.includes('.service')).length : null;
  const osRelease = await readText('/etc/os-release');
  const pretty = (osRelease.match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || 'Linux';
  const data = {
    hostname: os.hostname(), osName: pretty, kernel: os.release(), arch: os.arch(),
    cpuModel: (os.cpus()[0] || {}).model || 'CPU', cores: os.cpus().length,
    cpuPercent: Math.round(core.cpuPercent(cpuA, cpuB) * 10) / 10,
    memTotal: mem.total, memUsed: mem.used,
    memPercent: mem.total ? Math.min(100, Math.round(1000 * mem.used / mem.total) / 10) : null,
    swapTotal: mem.swapTotal, swapUsed: mem.swapUsed,
    load: os.loadavg(), uptimeSec: Math.floor(os.uptime()),
    /* null (unknown), never 0, when df failed: a 0% root disk would be
       a false "plenty of space" reading. */
    disks, diskPercent: rootDisk ? rootDisk.percent : null, batteryPercent, charging, tempC,
    failedServices: failedCount, home: HOME, user: os.userInfo().username,
  };
  data.health = core.healthScore({ ...data, load1: data.load[0] });
  return data;
}

async function dirSizes(paths) {
  const bin = scannerPath();
  if (bin && paths.length) {
    const r = await run(bin, ['sizes', ...paths], 120000);
    if (r.code === 0 && !r.truncated) {
      const rows = r.out.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      /* Accept scanner rows only when complete and sane; a partial or
         corrupt result must fall back, never silently drop folders. */
      const complete = rows.length === paths.length && rows.every((row, i) =>
        row.path === paths[i] && Number.isFinite(row.bytes) && row.bytes >= 0 &&
        Number.isFinite(row.files) && row.files >= 0);
      if (complete) return rows.map(row => ({ ...row, truncated: !!row.truncated }));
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
  // The walk guard is a cap: report it instead of silently under-counting.
  return { bytes, files, truncated: stack.length > 0 };
}

async function cleanerScan() {
  const cacheDir = path.join(HOME, '.cache');
  let cacheItems = [];
  try {
    const names = (await fsp.readdir(cacheDir, { withFileTypes: true }))
      .filter(e => !e.isSymbolicLink()).map(e => path.join(cacheDir, e.name));
    cacheItems = core.sortBySizeDesc(await dirSizes(names))
      .filter(r => r.bytes > 0)
      .map(r => ({ id: r.path, label: path.basename(r.path), path: r.path, bytes: r.bytes, files: r.files, truncated: !!r.truncated, kind: 'path' }));
  } catch {}
  const thumb = cacheItems.filter(i => /thumbnail/i.test(i.label));
  const cache = cacheItems.filter(i => !/thumbnail/i.test(i.label));
  const trashDirs = [path.join(HOME, '.local/share/Trash/files'), path.join(HOME, '.local/share/Trash/info')];
  let trashItems = [];
  for (const d of trashDirs) {
    try {
      const names = (await fsp.readdir(d, { withFileTypes: true }))
        .filter(e => !e.isSymbolicLink()).map(e => path.join(d, e.name));
      trashItems.push(...(await dirSizes(names)).map(r => ({
        id: r.path, label: path.basename(r.path), path: r.path, bytes: r.bytes, files: r.files, truncated: !!r.truncated, kind: 'path' })));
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
  for (const c of categories) {
    c.bytes = c.items.reduce((a, i) => a + i.bytes, 0);
    /* Cap the rendered/IPC list to the largest items; the cap and the
       true total are reported so nothing is silently hidden. Cleaning
       the shown items and rescanning reveals the next batch. */
    c.items = core.sortBySizeDesc(c.items);
    c.totalItems = c.items.length;
    c.itemLimit = 500;
    c.truncated = c.items.length > c.itemLimit;
    if (c.truncated) c.items = c.items.slice(0, c.itemLimit);
  }
  return categories;
}

function makePlan(items) {
  /* Prune expired plans and cap the map: repeated plan creation must not
     grow main-process memory without bound. */
  const now = Date.now();
  for (const [key, plan] of plans) if (plan.expires < now) plans.delete(key);
  while (plans.size >= 20) plans.delete(plans.keys().next().value);
  const id = crypto.randomBytes(16).toString('hex');
  plans.set(id, { items, expires: now + 5 * 60 * 1000 });
  return id;
}
async function executePlan(planId) {
  // Claim first, synchronously: a busy refusal must not consume the plan.
  return jobClaim.run('cleaning', async () => {
  const plan = plans.get(planId);
  plans.delete(planId);
  if (!plan || plan.expires < Date.now()) throw new Error('This cleaning plan expired. Scan again.');
  let freed = 0, freedPartial = false; const results = [];
  for (const item of plan.items) {
    try {
      if (item.kind === 'path') {
        if (!core.isSafeCleanTarget(HOME, item.path)) throw new Error('Blocked unsafe path');
        const st = await fsp.lstat(item.path);
        if (st.isSymbolicLink()) throw new Error('Refused symbolic link');
        // Re-check after resolving symlinks in every ancestor: a symlinked
        // ~/.cache or Trash component must not redirect deletion outside
        // the allowlist (lexical path.resolve alone cannot see that).
        const realHome = await fsp.realpath(HOME);
        const realTarget = await fsp.realpath(item.path);
        if (!core.isSafeCleanTarget(realHome, realTarget))
          throw new Error('Blocked path that resolves outside the cleaning allowlist');
        await fsp.rm(item.path, { recursive: true, force: true });
        // Read-back verification for every path item, not a sample.
        const stillThere = await fsp.lstat(item.path).then(() => true, () => false);
        if (stillThere) throw new Error('Item still exists after cleaning');
      } else if (item.kind === 'journal') {
        const r = await run('journalctl', ['--user', '--vacuum-time=7d'], 60000);
        if (r.code !== 0) throw new Error(r.err.trim() || 'Journal vacuum failed');
      } else if (item.kind === 'apt') {
        const r = await run('pkexec', ['apt-get', 'clean'], 120000);
        if (r.code !== 0) throw new Error('Administrator approval was cancelled or cleaning failed');
      } else throw new Error('Unknown item');
      /* Only removed paths have a known size. Journal vacuum keeps
         7 days and apt clean may free less than the cache size, so
         counting their full size as freed would overstate it. */
      if (item.kind === 'path') freed += item.bytes || 0;
      else freedPartial = true;
      results.push({ label: item.label, ok: true });
    } catch (e) { results.push({ label: item.label, ok: false, error: String(e.message || e) }); }
  }
  return { freed, freedPartial, results };
  });
}

async function diskScan() {
  let names = [], inputTruncated = false;
  try {
    const entries = (await fsp.readdir(HOME, { withFileTypes: true }))
      .filter(e => !e.isSymbolicLink());
    inputTruncated = entries.length > 2000;
    names = entries.slice(0, 2000).map(e => path.join(HOME, e.name));
  } catch {}
  const allFolders = core.sortBySizeDesc(await dirSizes(names));
  const folders = allFolders.slice(0, 30)
    .map(r => ({ ...r, label: path.basename(r.path) }));
  let largest = [], largestTruncated = false, largestError = '';
  const bin = scannerPath();
  if (!bin) {
    largestError = 'The Rust scanner is unavailable, so largest files cannot be listed. Folder sizes above use the Node fallback.';
  } else {
    const r = await run(bin, ['largest', HOME, '25'], 120000);
    if (r.code !== 0) {
      largestError = 'The largest-file scan failed, so this list is unavailable rather than empty.';
    } else {
      const rows = r.out.trim().split('\n').filter(Boolean)
        .map(l => { try { return JSON.parse(l); } catch { return null; } });
      /* Validate scanner rows like dirSizes does: a corrupt row or a
         path outside home must not be presented as a real file. */
      const sane = rows.every(f => f && typeof f.path === 'string' &&
        (f.path === HOME || f.path.startsWith(HOME + path.sep)) &&
        Number.isFinite(f.bytes) && f.bytes >= 0);
      if (!sane || r.truncated) {
        largestError = 'The largest-file scan returned incomplete data, so this list is unavailable rather than partial.';
      } else {
        largest = rows.slice(0, 25)
          .map(f => ({ path: f.path, bytes: f.bytes, truncated: !!f.truncated }))
          .sort((a, b) => b.bytes - a.bytes);
        // Exactly 25 rows means the cap may be hiding more; say so. The
        // scanner also flags guard/unreadable truncation per row.
        largestTruncated = largest.length >= 25 || largest.some(f => f.truncated);
      }
    }
  }
  return {
    folders, foldersTotal: allFolders.length, foldersLimit: 30,
    foldersTruncated: allFolders.length > folders.length || inputTruncated,
    foldersInputTruncated: inputTruncated,
    sizesTruncated: allFolders.some(f => f.truncated),
    largest, largestLimit: 25, largestTruncated, largestError,
    engine: bin ? 'Rust scanner' : 'Node fallback',
  };
}

async function services(scope) {
  const base = scope === 'user' ? ['--user'] : [];
  const [units, files] = await Promise.all([
    run('systemctl', [...base, 'list-units', '--type=service', '--all', '--no-legend', '--plain'], 15000),
    run('systemctl', [...base, 'list-unit-files', '--type=service', '--no-legend', '--plain'], 15000),
  ]);
  if (units.code !== 0)
    throw new Error('Service list is not available on this system (systemctl failed).');
  const states = core.parseUnitFiles(files.out);
  const rows = core.parseSystemctlUnits(units.out)
    .map(u => ({ ...u, enabled: states[u.unit] || 'unknown', scope }))
    .sort((a, b) => (a.active === 'failed' ? 0 : 1) - (b.active === 'failed' ? 0 : 1) || a.unit.localeCompare(b.unit));
  return { rows, total: rows.length, truncated: !!(units.truncated || files.truncated) };
}
async function serviceAction(scope, unit, action) {
  return jobClaim.run('service action', async () => {
  if (!core.validateUnit(unit)) throw new Error('Invalid service name');
  if (!['start', 'stop', 'restart', 'enable', 'disable'].includes(action)) throw new Error('Invalid action');
  const args = scope === 'user' ? ['--user', action, unit] : [action, unit];
  const r = scope === 'user'
    ? await run('systemctl', args, 60000)
    : await run('pkexec', ['systemctl', ...args], 120000);
  if (r.code !== 0) throw new Error((r.err || '').trim().split('\n').slice(-2).join(' ') || 'Service action failed');
  /* Read-back for enable/disable: systemctl exiting 0 is not proof the
     unit file state actually changed (masked/static units). */
  if (action === 'enable' || action === 'disable') {
    const check = await run('systemctl',
      [...(scope === 'user' ? ['--user'] : []), 'is-enabled', unit], 15000);
    const state = check.out.trim().split('\n')[0] || '';
    const okState = action === 'enable'
      ? /^(enabled|enabled-runtime|static|indirect|generated|transient)$/.test(state)
      : /^(disabled|masked|masked-runtime)$/.test(state);
    if (!okState)
      throw new Error(`Service ${action} could not be verified (state: ${state || 'unknown'}).`);
  }
  return { ok: true };
  });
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
        file: name, scope,
        name: String(entry.Name || name.replace(/\.desktop$/, '')).slice(0, 300),
        exec: String(entry.Exec || '').slice(0, 1000),
        comment: String(entry.Comment || '').slice(0, 500),
        enabled: core.desktopEnabled(entry),
      });
    }
  }
  const rows = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  /* Cap the IPC payload; truncation is reported, never silent. */
  return { rows: rows.slice(0, 500), total: rows.length, limit: 500,
    truncated: rows.length > 500 };
}
async function startupToggle(file, enabled) {
  return jobClaim.run('startup change', async () => {
  if (!/^[A-Za-z0-9._-]+\.desktop$/.test(file)) throw new Error('Invalid startup file');
  const userDir = path.join(HOME, '.config/autostart');
  /* Check ancestors before mkdir: creating through a symlinked
     ~/.config would already write outside home before the refusal. */
  for (const ancestor of [path.join(HOME, '.config'), userDir]) {
    const st = await fsp.lstat(ancestor).catch(() => null);
    if (st && st.isSymbolicLink()) throw new Error('Refused symbolic link in autostart path');
    if (st && !st.isDirectory()) throw new Error('Autostart path is not a folder');
  }
  await fsp.mkdir(userDir, { recursive: true });
  // A symlinked autostart directory must not redirect the write elsewhere.
  const realHome = await fsp.realpath(HOME);
  if (await fsp.realpath(userDir) !== path.join(realHome, '.config', 'autostart'))
    throw new Error('Refused symbolic link in autostart path');
  const target = path.join(userDir, file);
  let text = await readText(target);
  if (!text) text = await readText(path.join('/etc/xdg/autostart', file));
  if (!text) throw new Error('Startup entry not found');
  const st = await fsp.lstat(target).catch(() => null);
  if (st && st.isSymbolicLink()) throw new Error('Refused symbolic link');
  // Atomic write via a unique temp file: a crash or a second toggle can
  // never truncate or overwrite the pending entry in place.
  const tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    await fsp.writeFile(tmp, core.setDesktopEnabled(text, !!enabled), { encoding: 'utf8', flag: 'wx' });
    await fsp.rename(tmp, target);
  } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  const written = core.parseDesktopEntry(await readText(target));
  if (core.desktopEnabled(written) !== !!enabled)
    throw new Error('Startup change could not be verified');
  return { ok: true };
  });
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
        pid, name, uid, state: stat.state, startTicks,
        cpuPercent: Math.round(1000 * (stat.cpuTicks / ticks) / ageSec) / 10,
        rss: stat.rssPages * pageSize,
        command: (() => { const c = cmdline.replace(/\0/g, ' ').trim();
          return c.length > 240 ? c.slice(0, 239) + '…' : (c || name); })(),
        commandTruncated: cmdline.replace(/\0/g, ' ').trim().length > 240,
        mine: uid === process.getuid(),
      });
    } catch {}
  }
  const sorted = rows.sort((a, b) => b.cpuPercent - a.cpuPercent || b.rss - a.rss);
  const shown = sorted.slice(0, 120);
  return { rows: shown, total: sorted.length, limit: 120, truncated: sorted.length > shown.length };
}

async function packages() {
  const [dpkg, upgradable, snap, flatpak] = await Promise.all([
    run('dpkg-query', ['-W', '-f=${Package}\n'], 30000),
    run('apt', ['list', '--upgradable'], 60000),
    run('snap', ['list'], 30000),
    run('flatpak', ['list', '--app'], 30000),
  ]);
  const upgradableKnown = upgradable.code === 0;
  const upgradableAll = upgradableKnown
    ? upgradable.out.split('\n').filter(l => l.includes('/')).map(l => l.split('/')[0]) : [];
  return {
    deb: dpkg.code === 0 ? dpkg.out.trim().split('\n').filter(Boolean).length : null,
    upgradable: upgradableAll.slice(0, 100),
    upgradableTotal: upgradableKnown ? upgradableAll.length : null, upgradableLimit: 100,
    upgradableTruncated: upgradableAll.length > 100 || !!upgradable.truncated,
    snap: snap.code === 0 ? Math.max(0, snap.out.trim().split('\n').filter(Boolean).length - 1) : null,
    flatpak: flatpak.code === 0 ? flatpak.out.trim().split('\n').filter(Boolean).length : null,
  };
}

function guard(event) {
  /* Only this window's main frame on the bundled index page may call
     IPC: any other file:// sender (subframe, second window, navigated
     page) is refused, not merely any local file. */
  const frame = event.senderFrame;
  const indexUrl = require('url').pathToFileURL(path.join(__dirname, 'index.html')).href;
  if (!win || event.sender !== win.webContents || !frame ||
      frame !== win.webContents.mainFrame || frame.url !== indexUrl)
    throw new Error('Blocked sender');
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => { guard(event); return fn(payload || {}); });
}
handle('sf:snapshot', () => snapshot());
handle('sf:cleaner-scan', () => cleanerScan());
handle('sf:cleaner-plan', ({ items }) => {
  if (!Array.isArray(items) || !items.length || items.length > 500) throw new Error('Select at least one item');
  const seen = new Set();
  const clean = [];
  for (const i of items) {
    if (!i || typeof i !== 'object') throw new Error('Invalid item');
    const bytes = Number(i.bytes);
    if (i.path != null && String(i.path).length > 4096) throw new Error('Invalid item');
    const item = {
      kind: String(i.kind), label: String(i.label == null ? '' : i.label).slice(0, 200),
      path: i.path ? String(i.path) : undefined,
      /* Renderer-supplied size is display accounting only: clamp it to a
         finite, non-negative range so "freed" can never be Infinity,
         negative, or absurd. */
      bytes: Number.isFinite(bytes) ? Math.min(Math.max(0, bytes), 16 * 1024 ** 4) : 0,
    };
    /* Dedupe: the same path/journal/apt item twice would run twice
       (two administrator prompts for apt) and double-count freed bytes. */
    const key = `${item.kind}\0${item.path || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(item);
  }
  if (!clean.length) throw new Error('Select at least one item');
  for (const i of clean) {
    if (i.kind === 'path' && !core.isSafeCleanTarget(HOME, i.path)) throw new Error('Blocked unsafe path');
    if (!['path', 'journal', 'apt'].includes(i.kind)) throw new Error('Invalid item');
  }
  if (core.hasOverlappingPaths(clean.filter(i => i.kind === 'path').map(i => i.path)))
    throw new Error('Selected items overlap. Select only the containing folder.');
  return { planId: makePlan(clean), bytes: clean.reduce((a, i) => a + i.bytes, 0), count: clean.length };
});
handle('sf:cleaner-execute', ({ planId }) => {
  const id = String(planId);
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('This cleaning plan expired. Scan again.');
  return executePlan(id);
});
handle('sf:disk-scan', () => diskScan());
handle('sf:services', ({ scope }) => services(scope === 'user' ? 'user' : 'system'));
handle('sf:service-action', ({ scope, unit, action }) =>
  serviceAction(scope === 'user' ? 'user' : 'system', String(unit), String(action)));
handle('sf:startup', () => startupList());
handle('sf:startup-toggle', ({ file, enabled }) => {
  const name = String(file);
  if (name.length > 255) throw new Error('Invalid startup file');
  return startupToggle(name, !!enabled);
});
handle('sf:processes', () => processes());
handle('sf:process-kill', ({ pid, startTicks }) => jobClaim.run('ending a process', async () => {
  pid = Number(pid);
  if (!core.validatePid(pid, process.pid)) throw new Error('Invalid process');
  const status = await readText(`/proc/${pid}/status`);
  const uid = Number((status.match(/^Uid:\s*(\d+)/m) || [])[1]);
  if (uid !== process.getuid()) throw new Error('Only your own processes can be ended here');
  /* PID-reuse guard: the process the user confirmed (pid + start time)
     must still be the process at that pid, or nothing is signalled. */
  const statText = await readText(`/proc/${pid}/stat`);
  const nowTicks = Number(statText.slice(statText.lastIndexOf(')') + 2).trim().split(/\s+/)[19]);
  if (!Number.isFinite(Number(startTicks)) || Number(startTicks) <= 0 || nowTicks !== Number(startTicks))
    throw new Error('That process changed since the list was read. Refresh and try again.');
  process.kill(pid, 'SIGTERM');
  return { ok: true };
}));
handle('sf:logs', async () => {
  // Ask for one extra line so truncation is detected, never silent.
  const r = await run('journalctl', ['--user', '-p', 'warning', '-n', '121', '--no-pager', '-o', 'short-iso'], 20000);
  const allLines = r.out.trim().split('\n').filter(Boolean);
  return {
    lines: allLines.slice(-120), limit: 120,
    truncated: allLines.length > 120 || !!r.truncated,
    error: r.code === 0 ? '' : 'User journal is not available on this system.',
  };
});
handle('sf:packages', () => packages());
handle('sf:open-home', async () => {
  /* shell.openPath resolves with an error string on failure; ignoring it
     reported success when no folder opened. */
  const err = await shell.openPath(HOME);
  if (err) throw new Error(err);
  return { ok: true };
});

/* Back law (2026-12-17): closing the window asks Stay / Exit first,
   with stronger wording while work is running; a confirmed exit runs
   cleanup and waits for it, leaving no zombie processes. */
const backLaw = installBackLaw({
  app, dialog, ipcMain, appName: 'SystemForge',
  guardSender: guard,
  runningDetail: 'A cleaner, service, or scan operation is still running.',
  getRunning: () => jobClaim.busy || children.size > 0,
  cleanup: async () => {
    await waitUntil(() => !jobClaim.busy, 15000);
        await killChildrenAndWait(children);
  },
});
/* Screenshot writes are atomic and validated: an empty/failed capture
   must never truncate the existing docs screenshot to zero bytes
   (the 2026-12-16 zero-byte docs/screenshot.png failure). */
async function writeScreenshot(windowRef, name) {
  try {
    const png = (await windowRef.webContents.capturePage()).toPNG();
    const isPng = png.length > 1000 &&
      png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    if (!isPng) return false;
    const dir = app.isPackaged ? os.tmpdir() : path.join(__dirname, 'docs');
    const target = path.join(dir, name);
    const tmp = `${target}.tmp-${process.pid}`;
    await fsp.writeFile(tmp, png);
    await fsp.rename(tmp, target);
    return true;
  } catch { return false; }
}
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev'].includes(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-redirect', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  /* The renderer needs no device/notification permissions; deny by default
     instead of inheriting Electron's permissive session defaults. */
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  backLaw.guard(win);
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
        await writeScreenshot(win, 'screenshot.png');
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
          await writeScreenshot(win, 'screenshot-simulate.png');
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
  app.on('before-quit', () => { for (const c of children) killChildTree(c, 'SIGTERM'); });
}
