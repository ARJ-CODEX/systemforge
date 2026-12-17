// GameBoostForge MiniMax-lesson regression tests by A.R.J (2026-12-17).
// Real-spawn tests where the runner is exportable; main/renderer are not
// importable without Electron, so those guards are pinned statically and
// labelled as such (they do not prove computed layout or focus behaviour).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const { runChild, killChildTree } = require('../run-child.js');
const core = require('../core.js');

async function assertDead(pid) {
  for (let i = 0; i < 60; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`grandchild ${pid} is still alive (orphaned)`);
}

test('cap honesty: output cap is reported via truncated, never silent', async () => {
  const r = await runChild(process.execPath,
    ['-e', 'process.stdout.write("x".repeat(200000))'],
    { timeoutMs: 10000, maxOut: 1000 });
  assert.equal(r.truncated, true);
  assert.equal(r.code, 0);
  const small = await runChild(process.execPath, ['-e', 'console.log("ok")'],
    { timeoutMs: 10000, maxOut: 1000 });
  assert.equal(small.truncated, false);
});

test('cancel path: killChildTree settles the runner and kills the grandchild', async () => {
  const children = new Set();
  const script = "const {spawn}=require('child_process');" +
    "const g=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{stdio:'inherit'});" +
    "console.log('GPID '+g.pid); setTimeout(()=>{},30000);";
  const pending = runChild(process.execPath, ['-e', script],
    { timeoutMs: 20000, children });
  // Wait until the child is registered, then cancel like the quit path does.
  for (let i = 0; i < 100 && !children.size; i++)
    await new Promise(r => setTimeout(r, 20));
  assert.equal(children.size, 1);
  let seen = '';
  for (const child of children) child.stdout.on('data', d => { seen += d; });
  for (let i = 0; i < 250 && !/GPID \d+/.test(seen); i++)
    await new Promise(r => setTimeout(r, 20));
  assert.match(seen, /GPID \d+/, 'grandchild started');
  for (const child of children) killChildTree(child, 'SIGKILL');
  const r = await pending;
  const m = (r.out + seen).match(/GPID (\d+)/);
  assert.ok(m, r.out);
  await assertDead(Number(m[1]));
  assert.equal(children.size, 0, 'settled runner unregisters its child');
});

test('path guard: prefix-sibling and root targets are refused', () => {
  const home = '/home/demo';
  for (const bad of ['/home/demo/.cache-malicious/x', '/home/demo2/.cache/x',
    '/home/demo/.cache', '/home/demo/.local/share/Trash', '/home/demo',
    'relative/.cache/x', ''])
    assert.equal(core.isSafeCleanTarget(home, bad), false, bad);
  assert.equal(core.isSafeCleanTarget(home, '/home/demo/.local/share/Trash/files/a'), true);
});

test('timer: auto-refresh surfaces errors, is cleared on view change, no unref anywhere', () => {
  const app = read('app.js');
  assert.match(app, /const load = async \(\) => \{ try \{ const data = await api\.processes\(\);[^}]*render\(\); \} catch \(e\) \{ toast\(e\.message\); \} \}/,
    'refresh failure is shown, not a silent no-op');
  assert.match(app, /clearInterval\(refreshTimer\); refreshTimer = null;/,
    'leaving the view stops the refresh timer');
  for (const f of ['app.js', 'main.js', 'run-child.js', 'job-claim.js', 'back-law.js'])
    assert.doesNotMatch(read(f), /\.unref\(\)/, `${f}: no unref timer can drop pending work`);
});

test('focus: process search/refresh controls live outside the re-rendered table body', () => {
  const app = read('app.js');
  const procView = app.slice(app.indexOf('async function viewProcesses'));
  assert.ok(procView.indexOf('id="procSearch"') < procView.indexOf('id="procBody"'),
    'search input is in the toolbar, not inside #procBody');
  assert.match(procView, /renderTableGuarded\('processes', body, signature/,
    'auto-refresh re-renders only the table body, signature-guarded');
  assert.match(app, /tableSignatures\.get\(key\) === signature/,
    'unchanged refresh skips the rebuild, so focus survives');
  assert.match(app, /next\.focus\(\{ preventScroll: true \}\)/,
    'changed rebuild restores focus to the matching End button');
});

test('busy/single-use + atomic overwrite guards (static: main needs Electron)', () => {
  const main = read('main.js');
  assert.match(main, /const plan = plans\.get\(planId\);\s*\n\s*plans\.delete\(planId\);/,
    'cleaner plan is consumed before execution, so it cannot run twice');
  assert.match(main, /flag: 'wx'/, 'startup override uses an exclusive unique temp file');
  assert.match(main, /Startup change could not be verified/,
    'startup toggle read-back verifies the written state');
  assert.match(main, /Item still exists after cleaning/,
    'cleaner read-back verifies every path item, not a sample');
  const exec = main.slice(main.indexOf('async function executePlan'));
  assert.ok(exec.indexOf("jobClaim.run('cleaning'") < exec.indexOf('plans.delete(planId)'),
    'main-process job claim precedes plan consumption (busy refusal keeps the plan)');
});

test('CSP bars: paintBars clamps to 0-100 and repaints on DOM mutation', () => {
  const app = read('app.js');
  assert.match(app, /Math\.min\(100, Math\.max\(0, Number\(el\.dataset\.pct\) \|\| 0\)\)/);
  assert.match(app, /new MutationObserver\(paintBars\)/);
  // Computed-width proof needs the GUI smoke harness, not this unit suite.
});
