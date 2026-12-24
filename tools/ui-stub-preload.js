'use strict';
/* SystemForge overflow-audit stub by A.R.J: hostile long labels, paths,
   and oversized numbers so layout can be audited without system access. */
const { contextBridge } = require('electron');
const LONG = 'averylongunbrokenlabelthatmustneveroverflowitsframe0123456789abcdef';
const PATH = '/home/user/' + LONG + '/nested/' + LONG + '/file-name-that-is-very-long.tar.gz';
const HOSTILE = '<script>alert(1)</script>';
contextBridge.exposeInMainWorld('systemForge', {
  reportExitState: () => {},
  snapshot: async () => ({
    health: 100, hostname: LONG + '-workstation', osName: 'Ubuntu 24.04.3 LTS ' + LONG,
    kernel: '6.8.0-123456789-generic-' + LONG, arch: 'x86_64', cores: 128,
    cpuModel: 'Mock CPU ' + HOSTILE + ' ' + LONG, uptimeSec: 86400 * 1234 + 3600,
    load: [123.45, 98.76, 54.32], tempC: 123, batteryPercent: 100, charging: true,
    cpuPercent: 100, memPercent: 99, memUsed: 123456789012345, memTotal: 987654321098765,
    diskPercent: 100, failedServices: 123456, swapTotal: 123456789012, swapUsed: 98765432109,
    user: LONG, home: PATH,
    disks: [
      { mount: PATH, percent: 100, avail: 123456789012345 },
      { mount: '/', percent: 87, avail: 50000000000 },
      { mount: '/media/user/' + LONG, percent: 3, avail: 999999999999 },
    ],
  }),
  cleanerScan: async () => [
    { title: 'Browser and application caches ' + LONG,
      description: 'Cached files that applications can recreate. ' + LONG + ' ' + LONG,
      bytes: 123456789012,
      items: [
        { label: LONG, path: PATH, files: 123456789, bytes: 98765432101 },
        { label: HOSTILE, path: PATH, files: 42, bytes: 1234567 },
      ] },
    { title: 'Trash', description: 'Files in the trash.', bytes: 555000111222,
      items: [{ label: 'Trash contents', path: PATH, files: 987654, bytes: 555000111222 }] },
  ],
  cleanerPlan: async () => ({ planId: 'stub' }),
  cleanerExecute: async () => ({ freed: 123456789, results: [] }),
  diskScan: async () => ({
    engine: 'rust-' + LONG, foldersTotal: 3, foldersLimit: 30, foldersTruncated: false,
    sizesTruncated: false, largestLimit: 25, largestTruncated: false, largestError: '',
    folders: [
      { label: LONG, bytes: 987654321098 },
      { label: 'Documents', bytes: 12345678901 },
      { label: PATH, bytes: 555000111 },
    ],
    largest: [
      { path: PATH, bytes: 123456789012 },
      { path: '/home/user/Videos/' + LONG + '.mkv', bytes: 9876543210 },
    ],
  }),
  services: async () => ({ truncated: false, total: 2, rows: [
    { unit: LONG + '.service', description: 'Mock service ' + LONG + ' ' + HOSTILE,
      active: 'failed', sub: 'failed-' + LONG, enabled: 'enabled' },
    { unit: 'mock.service', description: 'Ordinary mock service', active: 'active',
      sub: 'running', enabled: 'disabled' },
  ] }),
  serviceAction: async () => ({}),
  startup: async () => ({ total: 2, limit: 500, truncated: false, rows: [
    { name: LONG, exec: PATH + ' --flag=' + LONG, scope: 'user-' + LONG,
      enabled: true, file: PATH + '.desktop' },
    { name: 'Mock App', exec: '/usr/bin/mock --minimized', scope: 'system',
      enabled: false, file: '/etc/xdg/autostart/mock.desktop' },
  ] }),
  startupToggle: async () => ({}),
  processes: async () => ({ truncated: false, total: 2, limit: 120, rows: [
    { name: LONG, command: PATH + ' --option=' + LONG, pid: 4194303, startTicks: 123456,
      cpuPercent: 1599.9, rss: 123456789012, mine: true },
    { name: HOSTILE, command: '/usr/bin/' + LONG, pid: 1234567,
      cpuPercent: 88.8, rss: 987654321, mine: false },
  ] }),
  processKill: async () => ({}),
  logs: async () => ({ truncated: false, limit: 120, lines: [
    'Dec 17 04:00:00 ' + LONG + ' kernel: warning ' + LONG + ' ' + PATH,
    'Dec 17 04:01:00 host app[1234567]: ' + HOSTILE + ' ' + LONG,
  ] }),
  packages: async () => ({
    deb: 1234567, snap: 12345, flatpak: 6789,
    upgradable: [LONG, 'lib' + LONG, HOSTILE, 'mock-package-123456789'],
    upgradableTotal: 4, upgradableLimit: 100, upgradableTruncated: false,
  }),
  openHome: async () => {},
});
