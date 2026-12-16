'use strict';
const path = require('path');

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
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
    if (match) m[match[1]] = Number(match[2]) * 1024;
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
  const idle = (v[3] || 0) + (v[4] || 0);
  const total = v.reduce((a, b) => a + b, 0);
  return { idle, total };
}
function cpuPercent(a, b) {
  if (!a || !b || b.total <= a.total) return 0;
  return clamp(100 * (1 - (b.idle - a.idle) / (b.total - a.total)), 0, 100);
}
function parseDf(text) {
  const rows = [];
  for (const line of String(text).trim().split('\n').slice(1)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 6) continue;
    const mount = p.slice(5).join(' ');
    const total = Number(p[1]), used = Number(p[2]), avail = Number(p[3]);
    if (!total || /^(tmpfs|devtmpfs|udev|overlay|shm)$/.test(p[0])) continue;
    if (/^\/(snap|run|etc|usr|proc|sys|dev)\//.test(mount)) continue;
    rows.push({ filesystem: p[0], total, used, avail, mount,
      percent: total ? Math.round(1000 * used / total) / 10 : 0 });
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
const UNIT_RE = /^[A-Za-z0-9:_.@-]+\.service$/;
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
  return entry.Hidden !== 'true' && entry['X-GNOME-Autostart-enabled'] !== 'false';
}
function setDesktopEnabled(text, enabled) {
  let out = String(text);
  const set = (key, value) => {
    const re = new RegExp(`^${key.replace(/[-]/g, '\\-')}=.*$`, 'm');
    if (re.test(out)) out = out.replace(re, `${key}=${value}`);
    else out = out.replace(/(\[Desktop Entry\]\n)/, `$1${key}=${value}\n`);
  };
  set('Hidden', enabled ? 'false' : 'true');
  set('X-GNOME-Autostart-enabled', enabled ? 'true' : 'false');
  return out;
}
function cleanRoots(home) {
  return [
    path.join(home, '.cache'),
    path.join(home, '.local', 'share', 'Trash'),
    path.join(home, '.local', 'share', 'recently-used.xbel'),
  ];
}
function isSafeCleanTarget(home, target) {
  if (typeof home !== 'string' || typeof target !== 'string' || !path.isAbsolute(target)) return false;
  const resolved = path.resolve(target);
  const homeResolved = path.resolve(home);
  if (resolved === homeResolved || resolved === '/' || resolved === path.join(homeResolved, '.cache')) return false;
  return cleanRoots(homeResolved).some(root => {
    const r = path.resolve(root);
    return resolved === r || resolved.startsWith(r + path.sep);
  }) && resolved !== path.join(homeResolved, '.local', 'share', 'Trash');
}
function parseProcStat(text) {
  const close = String(text).lastIndexOf(')');
  if (close < 0) return null;
  const rest = String(text).slice(close + 2).trim().split(/\s+/);
  // rest[0]=state(field3); utime field14 -> rest[11], stime field15 -> rest[12], rss field24 -> rest[21]
  return { state: rest[0], cpuTicks: Number(rest[11]) + Number(rest[12]), rssPages: Number(rest[21]) };
}
function parseJournalUsage(text) {
  const m = String(text).match(/take up\s+([\d.]+)\s*([KMGT]?B?)/i) || String(text).match(/([\d.]+)\s*([KMGT])B?/);
  if (!m) return 0;
  const mult = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return Math.round(Number(m[1]) * (mult[m[2].replace('B', '')] || 1));
}
function sortBySizeDesc(rows) { return [...rows].sort((a, b) => (b.bytes || 0) - (a.bytes || 0)); }

module.exports = { formatBytes, clamp, healthScore, parseMeminfo, parseCpuStat, cpuPercent,
  parseDf, parseSystemctlUnits, parseUnitFiles, validateUnit, validatePid,
  parseDesktopEntry, desktopEnabled, setDesktopEnabled, cleanRoots, isSafeCleanTarget,
  parseProcStat, parseJournalUsage, sortBySizeDesc };
