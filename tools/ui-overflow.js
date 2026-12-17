'use strict';
/* SystemForge visual overflow audit by A.R.J (2026-12-17).
   Renders every view with hostile seeded data (tools/ui-stub-preload.js)
   at 800x600, 1024x768, 1280x800 and at large root font (22px), opens
   modals/detail panels, and asserts: no document horizontal scroll, no
   visible element extends beyond the viewport horizontally, no text
   container overflows its frame (intentional ellipsis and scrollable
   pre/table wrappers allowed), big numbers stay inside their card.
   Failure screenshots go to ../../desktop-overflow-audit-2026-12-17-shots/.
   Run: xvfb-run -a npx electron --no-sandbox tools/ui-overflow.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const APP = 'systemforge';
const ACTIONS = {
  "cleaner": [
    [
      "clean-modal",
      "document.querySelector('#content input[type=checkbox]')?.click(); document.querySelector('#cleanBtn')?.click();"
    ]
  ],
  "services": [
    [
      "service-modal",
      "document.querySelector('[data-unit]')?.click();"
    ]
  ],
  "startup": [
    [
      "startup-modal",
      "document.querySelector('[data-file]')?.click();"
    ]
  ],
  "processes": [
    [
      "kill-modal",
      "document.querySelector('[data-kill]')?.click();"
    ]
  ]
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0, checks = 0, shots = 0;
const shotDir = process.env.OVERFLOW_SHOTS ||
  path.join(__dirname, '..', '..', 'desktop-overflow-audit-2026-12-17-shots', APP);

const AUDIT = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  const docOver = Math.max(document.documentElement.scrollWidth,
    document.body ? document.body.scrollWidth : 0) - vw;
  if (docOver > 1) out.push('document horizontal overflow ' + docOver + 'px');
  const name = el => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    if (el.className && typeof el.className === 'string')
      s += '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.');
    const t = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
    return s + (t ? ' "' + t + '"' : '');
  };
  const scrollableAncestor = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return p;
    }
    return null;
  };
  const els = document.querySelectorAll('body *');
  for (const el of els) {
    if (el.closest('#drawer')) {
      const d = document.querySelector('#drawer');
      const dr = d.getBoundingClientRect();
      // Closed off-canvas drawer (incl. mid-transition after a resize).
      if (!d.classList.contains('open') && (d.hidden || dr.right <= 0 ||
          getComputedStyle(d).position === 'fixed')) continue;
    }
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const clipped = scrollableAncestor(el);
    if (!clipped && (r.right > vw + 1 || r.left < -1)) {
      out.push('viewport-overflow ' + name(el) +
        ' left=' + Math.round(r.left) + ' right=' + Math.round(r.right) + ' vw=' + vw);
    }
    const tag = el.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA', 'CANVAS', 'SVG', 'IMG', 'BR'].includes(tag)) continue;
    if (cs.overflowX !== 'visible') continue; // scrollable/ellipsis/clipped by design
    const hasText = [...el.childNodes].some(n =>
      n.nodeType === 3 && n.textContent.trim());
    if (!hasText && !el.children.length) continue;
    if (hasText && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      out.push('text-overflow ' + name(el) + ' scrollW=' + el.scrollWidth +
        ' clientW=' + el.clientWidth);
    }
  }
  // Big numbers / timers must sit fully inside their card and the viewport.
  for (const el of document.querySelectorAll(
      '.big, .value, .stat, .score, #healthScore, #scoreValue')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const card = el.closest('.card, .panel, .ring, .score-ring');
    if (card) {
      const c = card.getBoundingClientRect();
      if (r.left < c.left - 1 || r.right > c.right + 1)
        out.push('big-number-outside-card ' + name(el) +
          ' left=' + Math.round(r.left) + ' right=' + Math.round(r.right) +
          ' card=' + Math.round(c.left) + '..' + Math.round(c.right));
    }
    if (el.scrollWidth > el.clientWidth + 1)
      out.push('big-number-clipped ' + name(el) + ' scrollW=' + el.scrollWidth +
        ' clientW=' + el.clientWidth);
  }
  return [...new Set(out)].slice(0, 25);
})()`;

app.whenReady().then(async () => {
  fs.mkdirSync(shotDir, { recursive: true });
  const win = new BrowserWindow({
    width: 1280, height: 800, show: true,
    webPreferences: {
      preload: path.join(__dirname, 'ui-stub-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  await win.loadFile(path.join(__dirname, '..', 'index.html'));
  await sleep(900);
  const js = code => win.webContents.executeJavaScript(code).catch(e => {
    console.log('  (page js error: ' + e.message + ')'); return null;
  });

  const views = await js(
    `[...document.querySelectorAll('[data-view]')].map(b => b.dataset.view)`);
  console.log(APP + ' views: ' + (views || []).join(', '));

  async function gotoView(v) {
    await js(`(async () => {
      const btn = document.querySelector('[data-view="${v}"]');
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const visible = r.width > 0 && r.left >= -1 &&
        r.right <= document.documentElement.clientWidth + 1 &&
        getComputedStyle(btn).display !== 'none';
      if (!visible) {
        const burger = document.querySelector('#menuBtn, #hamburger');
        if (burger) burger.click();
        await new Promise(r2 => setTimeout(r2, 350));
      }
      document.querySelector('[data-view="${v}"]')?.click();
    })()`);
    await sleep(420);
  }
  async function closeOverlays() {
    await js(`(() => {
      document.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Escape', bubbles: true }));
      for (const b of document.querySelectorAll('button')) {
        if (/^(cancel|close)$/i.test(b.textContent.trim()) &&
            b.getBoundingClientRect().width) { b.click(); break; }
      }
      const scrim = document.querySelector('#scrim');
      const drawer = document.querySelector('#drawer');
      if (scrim && !scrim.hidden && drawer && drawer.classList.contains('open'))
        scrim.click();
    })()`);
    await sleep(180);
  }
  async function audit(label) {
    checks++;
    const violations = await js(AUDIT);
    if (!violations) { console.log('FAIL  ' + label + ' — audit crashed'); failures++; return; }
    if (violations.length) {
      failures++;
      console.log('FAIL  ' + label);
      for (const v of violations) console.log('        ' + v);
      if (shots < 40) {
        shots++;
        const file = path.join(shotDir,
          label.replace(/[^a-z0-9]+/gi, '_') + '.png');
        try { fs.writeFileSync(file, (await win.capturePage()).toPNG()); }
        catch (e) { console.log('        screenshot failed: ' + e.message); }
      }
    } else {
      console.log('PASS  ' + label);
    }
  }

  const configs = [
    [800, 600, ''], [1024, 768, ''], [1280, 800, ''],
    [800, 600, '22px'], [1280, 800, '22px'],
  ];
  for (const [w, h, font] of configs) {
    win.setSize(w, h);
    await sleep(300);
    await js(`document.documentElement.style.fontSize = '${font}'`);
    await sleep(200);
    const tag = `@${w}x${h}${font ? ' font22' : ''}`;
    for (const v of views || []) {
      await gotoView(v);
      await audit(`${v} ${tag}`);
      for (const [stepLabel, code] of (ACTIONS[v] || [])) {
        await js(`(() => { try { ${code} } catch (e) {} })()`);
        await sleep(420);
        await audit(`${v}+${stepLabel} ${tag}`);
        await closeOverlays();
      }
    }
  }
  await js(`document.documentElement.style.fontSize = ''`);
  console.log(failures
    ? `\nOverflow audit ${APP}: ${failures}/${checks} FAILURES, ${shots} screenshots in ${shotDir}`
    : `\nOverflow audit ${APP}: all ${checks} checks passed`);
  app.exit(failures ? 1 : 0);
});
