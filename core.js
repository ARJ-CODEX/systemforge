'use strict';
const path = require('path');

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
function clamp(v, lo, hi) {
  if (Number.isNaN(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}
function healthScore(s) {
  let score = 100;
  score -= clamp((s.cpuPercent || 0) - 70, 0, 30) * 0.5;
  score -= clamp((s.memPercent || 0) - 75, 0, 25) * 0.8;
  score -= clamp((s.diskPercent || 0) - 80, 0, 20) * 1.2;
  score -= clamp((s.failedServices || 0) * 4, 0, 20);
  score -= clamp(((s.load1 || 0) / Math.max(1, s.cores || 1) - 1) * 10, 0, 15);
  if (s.batteryPercent != null && s.batteryPercent < 20 && !s.charging) score -= 5;
  return Math.round(clamp(score, 0, 100));
}
function parseMeminfo(text) {
  const m = {};
  for (const line of String(text).split('\n')) {
    const match = line.match(/^(\w+):\s+(\d+)\s*kB/);
    if (match) {
      const bytes = Number(match[2]) * 1024;
      if (Number.isFinite(bytes)) m[match[1]] = bytes;
    }
  }
  const total = m.MemTotal || 0;
  const available = m.MemAvailable != null ? m.MemAvailable : (m.MemFree || 0);
  return { total, available, used: Math.max(0, total - available),
    swapTotal: m.SwapTotal || 0, swapUsed: Math.max(0, (m.SwapTotal || 0) - (m.SwapFree || 0)) };
}
function parseCpuStat(text) {
  const line = String(text).split('\n').find(l => l.startsWith('cpu '));
  if (!line) return null;
  const v = line.trim().split(/\s+/).slice(1).map(Number);
  if (!v.length || v.some(n => !Number.isFinite(n) || n < 0)) return null;
  const idle = (v[3] || 0) + (v[4] || 0);
  const total = v.reduce((a, b) => a + b, 0);
  return { idle, total };
}
function cpuPercent(a, b) {
  if (!a || !b || ![a.idle, a.total, b.idle, b.total].every(Number.isFinite)) return 0;
  if (b.total <= a.total) return 0;
  return clamp(100 * (1 - (b.idle - a.idle) / (b.total - a.total)), 0, 100);
}
function parseDf(text) {
  const rows = [];
  for (const line of String(text).trim().split('\n').slice(1)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 6) continue;
    const mount = p.slice(5).join(' ');
    const total = Number(p[1]), used = Number(p[2]), avail = Number(p[3]);
    /* Corrupt df output must never yield negative sizes or a percent
       outside 0-100 in the UI/health score. */
    if (![total, used, avail].every(n => Number.isFinite(n) && n >= 0) || !total) continue;
    if (/^(tmpfs|devtmpfs|udev|overlay|shm)$/.test(p[0])) continue;
    if (/^\/(snap|run|etc|usr|proc|sys|dev)\//.test(mount)) continue;
    rows.push({ filesystem: p[0], total, used, avail, mount,
      percent: clamp(Math.round(1000 * used / total) / 10, 0, 100) });
  }
  return rows.sort((a, b) => b.total - a.total);
}
function parseSystemctlUnits(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = line.trim().match(/^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (m) rows.push({ unit: m[1], load: m[2], active: m[3], sub: m[4], description: m[5] || '' });
  }
  return rows;
}
function parseUnitFiles(text) {
  const map = {};
  for (const line of String(text).split('\n')) {
    const m = line.trim().match(/^(\S+\.service)\s+(\S+)/);
    if (m) map[m[1]] = m[2];
  }
  return map;
}
/* First character must be alphanumeric: a leading '-' unit would be parsed
   by systemctl as an option, not a unit name (option injection). */
const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9:_.@-]*\.service$/;
function validateUnit(unit) { return typeof unit === 'string' && unit.length <= 200 && UNIT_RE.test(unit) && !unit.includes('..'); }
function validatePid(pid, selfPid) {
  return Number.isInteger(pid) && pid > 1 && pid !== selfPid && pid < 4194304;
}
function parseDesktopEntry(text) {
  const entry = {};
  let inEntry = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) { inEntry = line === '[Desktop Entry]'; continue; }
    if (!inEntry || !line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i > 0) entry[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return entry;
}
function desktopEnabled(entry) {
  const hidden = String((entry && entry.Hidden) || '').toLowerCase();
  const gnome = String((entry && entry['X-GNOME-Autostart-enabled']) || '').toLowerCase();
  return hidden !== 'true' && gnome !== 'false';
}
/* Rewrite only inside the [Desktop Entry] section. The previous regex
   version silently did nothing on CRLF files or a missing section (then
   read-back could report a false success), replaced a Hidden key in a
   different section, and left duplicate keys behind so the parser (last
   key wins) disagreed with the toggle. */
function setDesktopEnabled(text, enabled) {
  const source = String(text);
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const keys = [
    `Hidden=${enabled ? 'false' : 'true'}`,
    `X-GNOME-Autostart-enabled=${enabled ? 'true' : 'false'}`,
  ];
  const lines = source.split(/\r\n|\n/);
  const start = lines.findIndex(l => l.trim() === '[Desktop Entry]');
  if (start < 0) {
    const rest = lines.filter((l, i) => l !== '' || i < lines.length - 1);
    return ['[Desktop Entry]', ...keys, ...rest].join(eol) +
      (source === '' || source.endsWith('\n') ? '' : eol);
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim().startsWith('[')) { end = i; break; }
  }
  const kept = lines.slice(start + 1, end)
    .filter(l => !/^\s*(Hidden|X-GNOME-Autostart-enabled)\s*=/.test(l));
  return [...lines.slice(0, start + 1), ...keys, ...kept, ...lines.slice(end)].join(eol);
}
function cleanRoots(home) {
  return [
    path.join(home, '.cache'),
    path.join(home, '.local', 'share', 'Trash'),
    path.join(home, '.local', 'share', 'recently-used.xbel'),
  ];
}
function isSafeCleanTarget(home, target) {
  if (typeof home !== 'string' || typeof target !== 'string' ||
      !home || home.includes('\0') || target.includes('\0') ||
      home.length > 4096 || target.length > 4096 ||
      !path.isAbsolute(home) || !path.isAbsolute(target)) return false;
  const resolved = path.resolve(target);
  const homeResolved = path.resolve(home);
  if (resolved === homeResolved || resolved === '/' || resolved === path.join(homeResolved, '.cache')) return false;
  /* Container directories themselves are never targets: deleting
     Trash/files or Trash/info (instead of their children) breaks the
     trash layout other apps rely on. */
  const containers = [
    path.join(homeResolved, '.local', 'share', 'Trash'),
    path.join(homeResolved, '.local', 'share', 'Trash', 'files'),
    path.join(homeResolved, '.local', 'share', 'Trash', 'info'),
  ];
  if (containers.includes(resolved)) return false;
  return cleanRoots(homeResolved).some(root => {
    const r = path.resolve(root);
    return resolved === r || resolved.startsWith(r + path.sep);
  });
}
function parseProcStat(text) {
  const close = String(text).lastIndexOf(')');
  if (close < 0) return null;
  const rest = String(text).slice(close + 2).trim().split(/\s+/);
  // rest[0]=state(field3); utime field14 -> rest[11], stime field15 -> rest[12], rss field24 -> rest[21]
  const cpuTicks = Number(rest[11]) + Number(rest[12]);
  const rssPages = Number(rest[21]);
  return {
    state: rest[0] || '?',
    cpuTicks: Number.isFinite(cpuTicks) && cpuTicks >= 0 ? cpuTicks : 0,
    rssPages: Number.isFinite(rssPages) && rssPages >= 0 ? rssPages : 0,
  };
}
function parseJournalUsage(text) {
  const m = String(text).match(/take up\s+([\d.]+)\s*([KMGT]?B?)/i) || String(text).match(/([\d.]+)\s*([KMGT])B?/);
  if (!m) return 0;
  const mult = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  const bytes = Number(m[1]) * (mult[m[2].replace('B', '')] || 1);
  /* A corrupt/absurd journal size must not become an exabyte "freed"
     claim; cap at a generous 16 TiB like renderer-supplied plan bytes. */
  return Number.isFinite(bytes) ? Math.min(Math.max(0, Math.round(bytes)), 16 * 1024 ** 4) : 0;
}
/* True when two plan paths overlap (same, ancestor, or descendant):
   deleting the ancestor first makes the descendant fail and its bytes
   would be double-counted. */
function hasOverlappingPaths(paths) {
  const resolved = paths.map(p => path.resolve(p));
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      if (resolved[i] === resolved[j] ||
          resolved[i].startsWith(resolved[j] + path.sep) ||
          resolved[j].startsWith(resolved[i] + path.sep)) return true;
    }
  }
  return false;
}
function sortBySizeDesc(rows) { return [...rows].sort((a, b) => (b.bytes || 0) - (a.bytes || 0)); }

module.exports = { formatBytes, clamp, healthScore, parseMeminfo, parseCpuStat, cpuPercent,
  parseDf, parseSystemctlUnits, parseUnitFiles, validateUnit, validatePid,
  parseDesktopEntry, desktopEnabled, setDesktopEnabled, cleanRoots, isSafeCleanTarget,
  parseProcStat, parseJournalUsage, sortBySizeDesc, hasOverlappingPaths };
