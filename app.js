'use strict';
const api = window.systemForge;
const $ = s => document.querySelector(s);
/* CSP style-src 'self' blocks inline style attributes, so bar widths are
   carried in data-pct and applied through CSSOM as a custom property. */
function paintBars() {
  document.querySelectorAll('[data-pct]').forEach(el => {
    const v = Math.min(100, Math.max(0, Number(el.dataset.pct) || 0));
    el.style.setProperty('--pct', `${v}%`);
  });
}
new MutationObserver(paintBars).observe(document.documentElement, { childList: true, subtree: true });
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}
function fmtUptime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
const VIEWS = [
  ['overview', 'Overview', 'Your system at a glance'],
  ['cleaner', 'Cleaner', 'Preview first, clean only what you select'],
  ['disk', 'Disk', 'Where your storage goes'],
  ['services', 'Services', 'System and user services'],
  ['startup', 'Startup', 'Applications that start at login'],
  ['processes', 'Processes', 'Busiest processes right now'],
  ['logs', 'Logs and packages', 'Warnings, packages, and upgrades'],
  ['guide', 'Guide', 'How SystemForge works'],
  ['support', 'Support and Pro', 'Sponsor and Pro path'],
];
let current = 'overview';
let cleanerData = null;
let serviceScope = 'system';
let refreshTimer = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3600);
}
function loading(label) {
  $('#content').innerHTML = `<div class="loading"><div class="spinner"></div><span>${esc(label)}</span></div>`;
}
/* Table re-render guard (GameBoostForge lesson): rebuilding a table on
   every refresh/filter keystroke destroys the focused button/checkbox
   and scroll position. Skip the rebuild when the rendered signature is
   unchanged; when it does change, preserve focus, checked state, and
   scroll across the rebuild. */
const tableSignatures = new Map();
function focusKey(el) {
  const d = el.dataset || {};
  if (d.kill) return `kill:${d.kill}`;
  if (d.unit) return `unit:${d.unit}:${d.action}`;
  if (d.file) return `file:${d.file}`;
  return el.id ? `id:${el.id}` : `${el.tagName}:${el.textContent}`;
}
function renderTableGuarded(key, container, signature, buildHtml, bind) {
  if (!container) return false;
  if (tableSignatures.get(key) === signature && container.childElementCount) return false;
  tableSignatures.set(key, signature);
  const active = document.activeElement;
  const activeKey = active && container.contains(active) ? focusKey(active) : null;
  const checked = new Map();
  container.querySelectorAll('input[type=checkbox]')
    .forEach(cb => checked.set(focusKey(cb), cb.checked));
  const scrollY = window.scrollY, containerScroll = container.scrollTop;
  container.innerHTML = buildHtml();
  if (bind) bind();
  container.querySelectorAll('input[type=checkbox]').forEach(cb => {
    const k = focusKey(cb);
    if (checked.has(k)) cb.checked = checked.get(k);
  });
  if (activeKey) {
    const next = [...container.querySelectorAll('button, input, select, [tabindex]')]
      .find(el => focusKey(el) === activeKey);
    if (next) next.focus({ preventScroll: true });
  }
  container.scrollTop = containerScroll;
  window.scrollTo(window.scrollX, scrollY);
  return true;
}
function truncatedNotice(shown, total, limit, noun) {
  return total > shown
    ? `<p class="muted-text">Showing ${shown} of ${total} ${noun} (list capped at ${limit}); refine the filter to see the rest.</p>`
    : '';
}
let modalOpen = false;
function confirmModal(title, bodyHtml, confirmLabel, danger) {
  /* A second confirm while one is open (double-click) must not overwrite
     the first modal and leak its promise; refuse it as a cancel. */
  if (modalOpen) return Promise.resolve(false);
  modalOpen = true;
  const previouslyFocused = document.activeElement;
  return new Promise(resolve => {
    const root = $('#modalRoot');
    root.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2><div>${bodyHtml}</div>
      <div class="actions"><button class="btn ghost" id="mCancel">Cancel</button>
      <button class="btn ${danger ? 'danger' : ''}" id="mOk">${esc(confirmLabel)}</button></div></div></div>`;
    const done = v => {
      modalOpen = false;
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus({ preventScroll: true });
      resolve(v);
    };
    const onKey = e => {
      if (e.key === 'Escape') { done(false); return; }
      /* Focus trap: aria-modal is a lie if Tab can reach the buttons
         behind the dialog and activate them while it is open. */
      if (e.key === 'Tab') {
        const focusables = [...root.querySelectorAll('button')].filter(b => !b.disabled);
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        } else if (!root.contains(document.activeElement)) {
          e.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    root.querySelector('.modal-back').addEventListener('click', e => {
      if (e.target.classList.contains('modal-back')) done(false);
    });
    $('#mCancel').onclick = () => done(false);
    $('#mOk').onclick = () => done(true);
    $('#mCancel').focus();
  });
}
function buildNav() {
  $('#nav').innerHTML = VIEWS.map(([id, label]) =>
    `<button class="nav-item ${id === current ? 'active' : ''}" data-view="${id}"><span class="dot"></span>${esc(label)}</button>`).join('');
  document.querySelectorAll('.nav-item').forEach(b => b.onclick = () => show(b.dataset.view));
}
function show(view) {
  current = view;
  const meta = VIEWS.find(v => v[0] === view);
  $('#viewTitle').textContent = meta[1];
  $('#viewSub').textContent = meta[2];
  buildNav();
  $('#drawer').classList.remove('open'); $('#scrim').hidden = true;
  $('#menuBtn').setAttribute('aria-expanded', 'false');
  clearInterval(refreshTimer); refreshTimer = null;
  ({ overview: viewOverview, cleaner: viewCleaner, disk: viewDisk, services: viewServices,
     startup: viewStartup, processes: viewProcesses, logs: viewLogs, guide: viewGuide,
     support: viewSupport }[view])();
}

async function viewOverview() {
  loading('Reading system health…');
  try {
    const s = await api.snapshot();
    if (current !== 'overview') return;
    const circumference = 2 * Math.PI * 72;
    const offset = circumference * (1 - s.health / 100);
    const meter = (label, pct, sub) => `<div class="card"><h3>${label}</h3>
      <div class="big">${pct == null ? '—' : pct.toLocaleString('en-US') + '%'}</div>
      <div class="sub">${esc(pct == null ? 'Could not check' : sub)}</div>
      <div class="meter"><i data-pct="${pct == null ? 0 : Math.min(100, pct)}"></i></div></div>`;
    $('#content').innerHTML = `
      <div class="card hero">
        <div class="ring"><svg width="168" height="168">
          <circle cx="84" cy="84" r="72" fill="none" stroke="#26262e" stroke-width="13"/>
          <circle cx="84" cy="84" r="72" fill="none" stroke="url(#g)" stroke-width="13" stroke-linecap="round"
            stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"/>
          <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#ffd970"/><stop offset="1" stop-color="#e0232e"/></linearGradient></defs></svg>
          <div class="center"><div class="score" id="healthScore">${s.health}</div><div class="label">Health score</div></div>
        </div>
        <div>
          <div class="big big24">${esc(s.hostname)}</div>
          <div class="sub">${esc(s.osName)} · kernel ${esc(s.kernel)} · ${esc(s.arch)}</div>
          <div class="sub">${esc(s.cpuModel)} · ${s.cores} cores · up ${fmtUptime(s.uptimeSec)}</div>
          <div class="sub">Load ${s.load.map(v => v.toFixed(2)).join(' / ')}
            ${s.tempC != null ? ` · ${s.tempC.toLocaleString('en-US')} °C` : ''}
            ${s.batteryPercent != null ? ` · Battery ${s.batteryPercent}%${s.charging ? ' (charging)' : ''}` : ''}</div>
          <div class="mt14 flex-gap">
            <button class="btn" id="goCleaner">Scan for cleanup</button>
            <button class="btn ghost" id="openHome">Open home folder</button>
          </div>
        </div>
      </div>
      <div class="grid mt16">
        ${meter('Processor', s.cpuPercent, `${s.cores} cores`)}
        ${meter('Memory', s.memPercent, `${fmtBytes(s.memUsed)} of ${fmtBytes(s.memTotal)}`)}
        ${meter('Root disk', s.diskPercent, 'Main filesystem')}
        <div class="card"><h3>Failed services</h3><div class="big">${s.failedServices == null ? '—' : s.failedServices}</div>
          <div class="sub">${s.failedServices == null ? 'Could not check services' : s.failedServices ? 'Review them in Services' : 'All services healthy'}</div></div>
        <div class="card"><h3>Swap</h3><div class="big">${s.swapTotal ? fmtBytes(s.swapUsed) : 'Off'}</div>
          <div class="sub">${s.swapTotal ? 'of ' + fmtBytes(s.swapTotal) : 'No swap configured'}</div></div>
        <div class="card"><h3>Signed in as</h3><div class="big big22">${esc(s.user)}</div>
          <div class="sub">${esc(s.home)}</div></div>
      </div>
      <div class="card mt16"><h3>Filesystems</h3>
        ${s.disks.map(d => `<div class="bar-row"><span class="name">${esc(d.mount)}</span>
          <span class="meter"><i data-pct="${Math.min(100, d.percent)}"></i></span>
          <span>${d.percent.toLocaleString('en-US')}% · ${fmtBytes(d.avail)} free</span></div>`).join('') || '<div class="empty">No filesystems reported.</div>'}
      </div>`;
    $('#goCleaner').onclick = () => show('cleaner');
    $('#openHome').onclick = async () => { try { await api.openHome(); } catch (e) { toast(e.message); } };
  } catch (e) { if (current === 'overview') $('#content').innerHTML = `<div class="empty">Could not read system health.<br>${esc(e.message)}</div>`; }
}

async function viewCleaner(rescan) {
  /* A rescan finishing after the user left Cleaner must not paint its
     loading spinner over the view they moved to. */
  if (current !== 'cleaner') return;
  if (!cleanerData || rescan) {
    loading('Scanning caches, trash, journal, and package cache…');
    try { cleanerData = await api.cleanerScan(); }
    catch (e) { if (current === 'cleaner') $('#content').innerHTML = `<div class="empty">Scan failed.<br>${esc(e.message)}</div>`; return; }
  }
  if (current !== 'cleaner') return;
  const total = cleanerData.reduce((a, c) => a + c.bytes, 0);
  $('#content').innerHTML = `
    <div class="toolbar">
      <strong>${fmtBytes(total)} can be reviewed</strong>
      <span class="sub muted-text">Nothing is removed until you confirm the exact list.</span>
      <span class="spacer"></span>
      <button class="btn ghost" id="rescan">Rescan</button>
      <button class="btn danger" id="cleanBtn" disabled>Clean selected</button>
    </div>
    ${cleanerData.map((cat, ci) => `<div class="card cat">
      <div class="cat-head"><div><h3>${esc(cat.title)}</h3><p>${esc(cat.description)}</p></div>
      <span class="bytes">${fmtBytes(cat.bytes)}</span></div>
      ${cat.truncated ? `<p class="muted-text">Showing the largest ${cat.items.length} of ${cat.totalItems} items (list capped at ${cat.itemLimit}); clean and rescan to see the next batch.</p>` : ''}
      ${cat.items.length ? cat.items.map((item, ii) => `<div class="item">
        <input type="checkbox" id="ci-${ci}-${ii}" data-cat="${ci}" data-item="${ii}">
        <label for="ci-${ci}-${ii}">${esc(item.label)}
          ${item.path ? `<span class="path">${esc(item.path)}</span>` : ''}
          ${item.files ? `<span class="path">${item.files.toLocaleString('en-US')} files</span>` : ''}
          ${item.truncated ? '<span class="path">Size is a lower bound: this folder was too large to measure fully.</span>' : ''}</label>
        <span class="size">${fmtBytes(item.bytes)}</span></div>`).join('')
        : '<div class="empty pad18">Nothing to clean here.</div>'}
    </div>`).join('')}`;
  const update = () => {
    const chosen = selectedCleanItems();
    const btn = $('#cleanBtn');
    btn.disabled = !chosen.length;
    btn.textContent = chosen.length
      ? `Clean selected (${fmtBytes(chosen.reduce((a, i) => a + i.bytes, 0))})` : 'Clean selected';
  };
  document.querySelectorAll('#content input[type=checkbox]').forEach(cb => cb.onchange = update);
  $('#rescan').onclick = () => viewCleaner(true);
  $('#cleanBtn').onclick = async () => {
    const chosen = selectedCleanItems();
    const list = chosen.map(i => `${esc(i.label)} — ${fmtBytes(i.bytes)}`).join('<br>');
    const ok = await confirmModal('Clean selected items?',
      `<p>These items will be removed permanently. Review the exact list:</p><div class="list">${list}</div>`,
      'Clean now', true);
    if (!ok) return;
    try {
      const plan = await api.cleanerPlan(chosen);
      const result = await api.cleanerExecute(plan.planId);
      const failed = result.results.filter(r => !r.ok);
      const freedNote = result.freedPartial
        ? `Freed about ${fmtBytes(result.freed)} from selected files; journal/package cache was also cleaned.`
        : `Freed about ${fmtBytes(result.freed)}.`;
      toast(failed.length
        ? `${freedNote} ${failed.length} item(s) could not be cleaned.`
        : `Done. ${freedNote}`);
      cleanerData = null;
      if (current === 'cleaner') viewCleaner(true);
    } catch (e) { toast(e.message); }
  };
}
function selectedCleanItems() {
  const out = [];
  document.querySelectorAll('#content input[type=checkbox]:checked').forEach(cb => {
    out.push(cleanerData[Number(cb.dataset.cat)].items[Number(cb.dataset.item)]);
  });
  return out;
}

async function viewDisk() {
  loading('Measuring home folders and largest files…');
  try {
    const d = await api.diskScan();
    if (current !== 'disk') return;
    const max = Math.max(1, ...d.folders.map(f => f.bytes));
    $('#content').innerHTML = `
      <div class="toolbar"><span class="muted-text">Measured with: ${esc(d.engine)}. Read-only view.</span>
      <span class="spacer"></span><button class="btn ghost" id="openHome2">Open home folder</button></div>
      <div class="card"><h3>Home folders</h3>
      ${d.foldersTruncated ? `<p class="muted-text">Showing the ${d.folders.length} largest of ${d.foldersTotal} home entries (list capped at ${d.foldersLimit})${d.foldersInputTruncated ? '; the home folder has more entries than were measured' : ''}.</p>` : ''}
      ${d.sizesTruncated ? '<p class="muted-text">Some folder sizes are lower bounds: a folder was too large to measure fully.</p>' : ''}
      ${d.folders.map(f => `<div class="bar-row"><span class="name">${esc(f.label)}</span>
        <span class="meter"><i data-pct="${Math.round(100 * f.bytes / max)}"></i></span>
        <span>${fmtBytes(f.bytes)}</span></div>`).join('') || '<div class="empty">No folders measured.</div>'}</div>
      <div class="card mt16"><h3>Largest files</h3>
      ${d.largestTruncated ? `<p class="muted-text">Showing the ${d.largestLimit} largest files; there may be more large files beyond this list.</p>` : ''}
      ${d.largestError ? `<div class="empty">${esc(d.largestError)}</div>` : d.largest.length ? `<table><thead><tr><th>File</th><th>Size</th></tr></thead><tbody>
        ${d.largest.map(f => `<tr><td class="mono">${esc(f.path)}</td><td>${fmtBytes(f.bytes)}</td></tr>`).join('')}
        </tbody></table>` : '<div class="empty">No large files found.</div>'}</div>`;
    $('#openHome2').onclick = async () => { try { await api.openHome(); } catch (e) { toast(e.message); } };
  } catch (e) { if (current === 'disk') $('#content').innerHTML = `<div class="empty">Disk scan failed.<br>${esc(e.message)}</div>`; }
}

viewServices.generation = 0;
async function viewServices() {
  $('#content').innerHTML = `
    <div class="toolbar">
      <select id="scopeSel" aria-label="Service scope">
        <option value="system" ${serviceScope === 'system' ? 'selected' : ''}>System services</option>
        <option value="user" ${serviceScope === 'user' ? 'selected' : ''}>User services</option>
      </select>
      <input type="search" id="svcSearch" placeholder="Filter services…" aria-label="Filter services">
      <label><input type="checkbox" id="failedOnly"> Failed only</label>
    </div><div id="svcBody"><div class="loading"><div class="spinner"></div><span>Loading services…</span></div></div>`;
  $('#scopeSel').onchange = e => { serviceScope = e.target.value; viewServices(); };
  /* Capture scope + generation: a slow load for the old scope/view must
     never render (or act) after the user switched scope or view. */
  const scope = serviceScope;
  const generation = ++viewServices.generation;
  const stale = () => generation !== viewServices.generation || current !== 'services';
  let rows = [], svcTruncated = false;
  try { const data = await api.services(scope); if (stale()) return; rows = data.rows || []; svcTruncated = !!data.truncated; }
  catch (e) { if (!stale() && $('#svcBody')) $('#svcBody').innerHTML = `<div class="empty">Could not list services.<br>${esc(e.message)}</div>`; return; }
  const render = () => {
    if (stale() || !$('#svcSearch')) return;
    const q = ($('#svcSearch').value || '').toLowerCase();
    const failedOnly = $('#failedOnly').checked;
    const filtered = rows.filter(r => (!failedOnly || r.active === 'failed') &&
      (!q || r.unit.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)));
    const shown = filtered.slice(0, 250);
    const signature = JSON.stringify([scope, q, failedOnly, shown, filtered.length, svcTruncated]);
    renderTableGuarded('services', $('#svcBody'), signature, () =>
      (svcTruncated ? '<p class="muted-text">The service list output was truncated by a size cap; some services may be missing.</p>' : '') +
      truncatedNotice(shown.length, filtered.length, 250, 'matching services') +
      (shown.length ? `<div class="card card-pad"><table>
      <thead><tr><th>Service</th><th>State</th><th>Enabled</th><th>Actions</th></tr></thead><tbody>
      ${shown.map(r => `<tr><td><span class="mono">${esc(r.unit)}</span><br><span class="small-muted">${esc(r.description)}</span></td>
        <td><span class="pill ${r.active === 'active' ? 'ok' : r.active === 'failed' ? 'bad' : 'dim'}">${esc(r.active)} · ${esc(r.sub)}</span></td>
        <td><span class="pill ${r.enabled === 'enabled' ? 'ok' : 'dim'}">${esc(r.enabled)}</span></td>
        <td><div class="row-actions">
          ${['start', 'stop', 'restart', 'enable', 'disable'].map(a =>
            `<button class="btn ghost small" data-unit="${esc(r.unit)}" data-action="${a}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}
        </div></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No services match.</div>'),
    () => document.querySelectorAll('[data-unit]').forEach(b => b.onclick = async () => {
      const ok = await confirmModal(`${b.dataset.action} service?`,
        `<p><span class="mono">${esc(b.dataset.unit)}</span> (${scope}) will be ${esc(b.dataset.action)}ed` +
        `${scope === 'system' ? ' after administrator approval' : ''}.</p>`,
        'Confirm', b.dataset.action === 'stop' || b.dataset.action === 'disable');
      if (!ok) return;
      try { await api.serviceAction(scope, b.dataset.unit, b.dataset.action); toast('Service updated.');
        if (current === 'services') viewServices(); }
      catch (e) { toast(e.message); }
    }));
  };
  $('#svcSearch').oninput = render;
  $('#failedOnly').onchange = render;
  render();
}

async function viewStartup() {
  loading('Reading login applications…');
  try {
    const data = await api.startup();
    if (current !== 'startup') return;
    const rows = Array.isArray(data) ? data : (data.rows || []);
    const startupTruncated = !Array.isArray(data) && !!data.truncated;
    $('#content').innerHTML = `
      <div class="toolbar"><span class="muted-text">Toggling writes a user override; system entries stay untouched.</span>
      <span class="spacer"></span><input type="search" id="startSearch" placeholder="Filter…" aria-label="Filter startup apps"></div>
      ${startupTruncated ? `<p class="muted-text">Showing ${rows.length} of ${data.total} startup applications (list capped at ${data.limit}).</p>` : ''}
      <div id="startBody"></div>`;
    const render = () => {
      const q = ($('#startSearch').value || '').toLowerCase();
      const shown = rows.filter(r => !q || r.name.toLowerCase().includes(q) || r.exec.toLowerCase().includes(q));
      const signature = JSON.stringify([q, shown]);
      renderTableGuarded('startup', $('#startBody'), signature, () =>
        shown.length ? `<div class="card card-pad"><table>
        <thead><tr><th>Application</th><th>Source</th><th>State</th><th></th></tr></thead><tbody>
        ${shown.map(r => `<tr><td><strong>${esc(r.name)}</strong><br><span class="mono muted-text">${esc(r.exec)}</span></td>
          <td><span class="pill dim">${esc(r.scope)}</span></td>
          <td><span class="pill ${r.enabled ? 'ok' : 'warn'}">${r.enabled ? 'Starts at login' : 'Disabled'}</span></td>
          <td><button class="btn ghost small" data-file="${esc(r.file)}" data-enabled="${r.enabled}">${r.enabled ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">No startup applications found.</div>',
      () => document.querySelectorAll('[data-file]').forEach(b => b.onclick = async () => {
        const enable = b.dataset.enabled !== 'true';
        const ok = await confirmModal(enable ? 'Enable at login?' : 'Disable at login?',
          `<p><span class="mono">${esc(b.dataset.file)}</span> will ${enable ? 'start' : 'not start'} when you log in.</p>`, 'Confirm', false);
        if (!ok) return;
        try { await api.startupToggle(b.dataset.file, enable); toast('Startup updated.');
          if (current === 'startup') viewStartup(); }
        catch (e) { toast(e.message); }
      }));
    };
    $('#startSearch').oninput = render;
    render();
  } catch (e) { if (current === 'startup') $('#content').innerHTML = `<div class="empty">Could not read startup apps.<br>${esc(e.message)}</div>`; }
}

async function viewProcesses() {
  $('#content').innerHTML = `
    <div class="toolbar"><input type="search" id="procSearch" placeholder="Filter processes…" aria-label="Filter processes">
    <label><input type="checkbox" id="autoRefresh"> Auto-refresh</label>
    <span class="muted-text">Processor share is averaged over process lifetime.</span></div>
    <div id="procBody"><div class="loading"><div class="spinner"></div><span>Reading processes…</span></div></div>`;
  let rows = [], procTotal = 0, procTruncated = false;
  const render = () => {
    const q = ($('#procSearch')?.value || '').toLowerCase();
    const filtered = rows.filter(r => !q || r.name.toLowerCase().includes(q) || r.command.toLowerCase().includes(q));
    const shown = filtered.slice(0, 80);
    const body = $('#procBody'); if (!body) return;
    const signature = JSON.stringify([q, shown, filtered.length, procTotal, procTruncated]);
    renderTableGuarded('processes', body, signature, () =>
      (procTruncated ? `<p class="muted-text">Showing the ${rows.length} busiest of ${procTotal} processes (list capped at 120); quieter processes are not listed.</p>` : '') +
      truncatedNotice(shown.length, filtered.length, 80, 'matching processes') +
      (shown.length ? `<div class="card card-pad"><table>
      <thead><tr><th>Process</th><th>PID</th><th>CPU</th><th>Memory</th><th></th></tr></thead><tbody>
      ${shown.map(r => `<tr><td><strong>${esc(r.name)}</strong><br><span class="mono muted-text">${esc(r.command)}</span></td>
        <td>${r.pid}</td><td>${r.cpuPercent.toLocaleString('en-US')}%</td><td>${fmtBytes(r.rss)}</td>
        <td>${r.mine ? `<button class="btn ghost small" data-kill="${r.pid}" data-start="${r.startTicks}" data-name="${esc(r.name)}">End</button>` : '<span class="pill dim">system</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No processes match.</div>'),
    () => document.querySelectorAll('[data-kill]').forEach(b => b.onclick = async () => {
      const ok = await confirmModal('End process?',
        `<p><strong>${esc(b.dataset.name)}</strong> (PID ${esc(b.dataset.kill)}) will receive a termination signal. Unsaved work in it may be lost.</p>`,
        'End process', true);
      if (!ok) return;
      try { await api.processKill(Number(b.dataset.kill), Number(b.dataset.start)); toast('Termination signal sent.'); load(); }
      catch (e) { toast(e.message); }
    }));
  };
  let loadGeneration = 0, loadInFlight = false;
  const load = async () => {
    /* Auto-refresh must not overlap itself: a slow older scan finishing
       after a newer one would repaint stale rows (and stale PIDs). */
    if (loadInFlight) return;
    loadInFlight = true;
    const generation = ++loadGeneration;
    try {
      const data = await api.processes();
      if (generation !== loadGeneration || current !== 'processes') return;
      rows = data.rows || []; procTotal = data.total || rows.length;
      procTruncated = !!data.truncated; render();
    } catch (e) { if (current === 'processes') toast(e.message); }
    finally { loadInFlight = false; }
  };
  $('#procSearch').oninput = render;
  $('#autoRefresh').onchange = e => {
    clearInterval(refreshTimer);
    refreshTimer = e.target.checked ? setInterval(load, 4000) : null;
  };
  load();
}

async function viewLogs() {
  loading('Reading journal warnings and package state…');
  try {
    const [logs, pkgs] = await Promise.all([api.logs(), api.packages()]);
    if (current !== 'logs') return;
    $('#content').innerHTML = `
      <div class="grid">
        <div class="card"><h3>Installed packages</h3><div class="big">${pkgs.deb == null ? '—' : pkgs.deb.toLocaleString('en-US')}</div><div class="sub">Debian packages</div></div>
        <div class="card"><h3>Upgrades available</h3><div class="big">${pkgs.upgradableTotal == null ? '—' : pkgs.upgradableTotal.toLocaleString('en-US')}</div><div class="sub">${pkgs.upgradableTotal == null ? 'Could not check package lists' : 'From local package lists'}</div></div>
        <div class="card"><h3>Snap / Flatpak</h3><div class="big">${pkgs.snap == null ? '—' : pkgs.snap} / ${pkgs.flatpak == null ? '—' : pkgs.flatpak}</div><div class="sub">Installed applications</div></div>
      </div>
      ${pkgs.upgradable.length ? `<div class="card mt16"><h3>Packages with upgrades</h3>
        <p class="mono break-word">${pkgs.upgradable.map(esc).join(', ')}</p>
        ${pkgs.upgradableTruncated ? `<p class="muted-text">Showing ${pkgs.upgradable.length} of ${pkgs.upgradableTotal} packages with upgrades (list capped at ${pkgs.upgradableLimit}).</p>` : ''}
        <p class="muted-text">Install upgrades with your system software updater. SystemForge never installs packages itself.</p></div>` : ''}
      <div class="card mt16"><h3>Recent user-journal warnings</h3>
      ${logs.truncated ? `<p class="muted-text">Showing the most recent ${logs.limit} warnings; older warnings are not listed.</p>` : ''}
      ${logs.error ? `<div class="empty">${esc(logs.error)}</div>`
        : `<pre class="logs">${logs.lines.map(esc).join('\n') || 'No warnings recorded.'}</pre>`}</div>`;
  } catch (e) { if (current === 'logs') $('#content').innerHTML = `<div class="empty">Could not read logs.<br>${esc(e.message)}</div>`; }
}

function viewGuide() {
  $('#content').innerHTML = `<div class="card guide">
    ${window.SF_GUIDE.map(([h, p]) => `<h3>${esc(h)}</h3><p>${esc(p)}</p>`).join('')}
  </div>`;
}
function viewSupport() {
  $('#content').innerHTML = `<div class="grid">
    <div class="card"><h3>Free</h3><div class="big">SystemForge</div>
      <p class="sub">Health, cleaner, disk, services, startup, processes, logs, and packages are free and fully usable.</p></div>
    <div class="card"><h3>Pro</h3><div class="big">Prepared</div>
      <p class="sub">License-key activation architecture is reserved. No checkout is active and no wallet address is published yet.</p>
      <button class="btn ghost" id="proBtn">Pro status</button></div>
    <div class="card"><h3>Sponsor</h3><div class="big">A.R.J</div>
      <p class="sub">Official project home: github.com/ARJ-CODEX. Sponsor and crypto gateway details will appear here only when officially published.</p></div>
  </div>`;
  $('#proBtn').onclick = () => toast('Pro is not active yet. The free version stays fully useful.');
}

const setDrawer = open => {
  $('#drawer').classList.toggle('open', open);
  $('#scrim').hidden = !open;
  $('#menuBtn').setAttribute('aria-expanded', String(open));
};
$('#menuBtn').onclick = () => setDrawer(!$('#drawer').classList.contains('open'));
$('#scrim').onclick = () => setDrawer(false);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#drawer').classList.contains('open') && !modalOpen)
    setDrawer(false);
});
$('#refreshBtn').onclick = () => show(current);
const motionBox = $('#reduceMotion');
/* Storage may be unavailable/full: a throw here must never blank the app. */
const storageGet = key => { try { return localStorage.getItem(key); } catch { return null; } };
const storageSet = (key, value) => { try { localStorage.setItem(key, value); } catch { /* preference simply will not persist */ } };
motionBox.checked = storageGet('systemforge.reduceMotion') === '1';
document.body.classList.toggle('reduced-motion', motionBox.checked);
motionBox.onchange = () => {
  document.body.classList.toggle('reduced-motion', motionBox.checked);
  storageSet('systemforge.reduceMotion', motionBox.checked ? '1' : '0');
};
window.addEventListener('beforeunload', () => clearInterval(refreshTimer));
buildNav();
show('overview');

/* ---------- Back law (2026-12-17) ----------
   Internal Back/navigation is immediate unless unsaved changes or a running
   operation would be lost; then a clear Keep/Discard (or Stay/Cancel)
   choice is shown. The renderer also reports dirty/running state to the
   main process, which asks Stay / Exit before the window closes. */
function backLawConfirm({ title, body, keepLabel = 'Keep editing', discardLabel = 'Discard' }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;' +
      'align-items:center;justify-content:center;padding:18px;box-sizing:border-box;' +
      'background:rgba(0,0,0,.72)';
    const card = document.createElement('div');
    card.style.cssText = 'box-sizing:border-box;width:min(440px,92vw);max-height:88vh;overflow:auto;' +
      'background:linear-gradient(160deg,#1c1a17,#0a0a0c 55%);color:#f5efe2;' +
      'border:1px solid #e8b33c;border-radius:16px;padding:22px;' +
      'box-shadow:0 18px 50px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.14);' +
      'font:15px/1.5 system-ui,sans-serif';
    const h = document.createElement('h2');
    h.textContent = title;
    h.style.cssText = 'margin:0 0 10px;font-size:19px;color:#ffd977;overflow-wrap:anywhere';
    const p = document.createElement('p');
    p.textContent = body;
    p.style.cssText = 'margin:0 0 18px;color:#e8e0cd;overflow-wrap:anywhere';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap';
    const keep = document.createElement('button');
    keep.type = 'button'; keep.textContent = keepLabel;
    keep.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:transparent;color:#ffd977;border:1px solid #e8b33c;font:inherit;font-weight:600';
    const discard = document.createElement('button');
    discard.type = 'button'; discard.textContent = discardLabel;
    discard.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:linear-gradient(160deg,#ff4d55,#b3001b);color:#fff;border:1px solid #ff8a90;' +
      'font:inherit;font-weight:700;box-shadow:inset 0 1px 0 rgba(255,255,255,.35)';
    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(value);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    document.addEventListener('keydown', onKey, true);
    keep.addEventListener('click', () => done(false));
    discard.addEventListener('click', () => done(true));
    overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
    row.append(keep, discard);
    card.append(h, p, row);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    keep.focus();
  });
}
let __backLawLastState = '';
function backLawReport(bridge, dirty, running, detail) {
  const state = { dirty: !!dirty, running: !!running, detail: detail || '' };
  const key = JSON.stringify(state);
  if (key === __backLawLastState) return;
  __backLawLastState = key;
  try {
    if (bridge && typeof bridge.reportExitState === 'function') bridge.reportExitState(state);
  } catch { /* main process also tracks running work itself */ }
}
function backLawWatch(bridge, check) {
  const tick = () => {
    try {
      const r = check() || {};
      backLawReport(bridge, r.dirty, r.running, r.detail);
    } catch { /* a transient DOM state must never break the app */ }
  };
  tick();
  const timer = setInterval(tick, 600);
  window.addEventListener('beforeunload', () => clearInterval(timer), { once: true });
  return timer;
}

/* A checked cleaner selection is unsaved work: closing must use the
   stronger wording instead of silently discarding the selection. */
backLawWatch(window.systemForge, () => {
  const selected = document.querySelectorAll(
    '#content input[type=checkbox][data-cat]:checked').length;
  return selected
    ? { dirty: true, detail: `${selected} cleaner item(s) are selected but not yet cleaned.` }
    : {};
});
