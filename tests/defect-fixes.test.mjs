// Defect-fix regressions by A.R.J (2026-12-17): table signature guards,
// silent caps, main-process job claims, setsid-escaped grandchildren.
// Real-spawn tests where exportable; main/renderer guards pinned statically
// (Electron is not importable here) and labelled as such.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const { runChild, killChildTree } = require('../run-child.js');
const { JobClaim } = require('../job-claim.js');

async function assertDead(pid) {
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch { return; }
    // A zombie reparented to PID 1 is dead even if not yet reaped.
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[0] === 'Z') return;
    } catch { return; }
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail(`grandchild ${pid} is still alive (orphaned)`);
}
const SETSID_PIPE = "const {spawn}=require('child_process');" +
  "const g=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:true,stdio:'inherit'});" +
  "console.log('GPID '+g.pid);";
const SETSID_NOPIPES = "const {spawn}=require('child_process');" +
  "const g=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:true,stdio:'ignore'});" +
  "console.log('GPID '+g.pid); setTimeout(()=>{},60000);";

test('setsid escapee holding pipes: parent exit settles and pipe holder is killed', async () => {
  const started = Date.now();
  const r = await runChild(process.execPath, ['-e', SETSID_PIPE + 'g.unref();'],
    { timeoutMs: 60000 });
  assert.ok(Date.now() - started < 45000, 'did not hang on escaped grandchild pipes');
  assert.equal(r.code, 0, r.err);
  const m = r.out.match(/GPID (\d+)/);
  assert.ok(m, `grandchild pid reported: ${r.out}`);
  await assertDead(Number(m[1]));
});

test('setsid escapee without pipes: cancel kills tracked descendant, hard-settles', async () => {
  const children = new Set();
  const pending = runChild(process.execPath, ['-e', SETSID_NOPIPES],
    { timeoutMs: 60000, children });
  for (let i = 0; i < 500 && !children.size; i++)
    await new Promise(r => setTimeout(r, 20));
  assert.equal(children.size, 1);
  let seen = '';
  for (const child of children) child.stdout.on('data', d => { seen += d; });
  for (let i = 0; i < 1500 && !/GPID \d+/.test(seen); i++)
    await new Promise(r => setTimeout(r, 20));
  assert.match(seen, /GPID \d+/, 'setsid grandchild started');
  for (const child of children) killChildTree(child, 'SIGKILL');
  const r = await pending;
  const m = (r.out + seen).match(/GPID (\d+)/);
  assert.ok(m, r.out);
  await assertDead(Number(m[1]));
  assert.equal(children.size, 0, 'settled runner unregisters its child');
});

test('setsid escapee: timeout kills the tree and hard-settles', async () => {
  const started = Date.now();
  const r = await runChild(process.execPath, ['-e', SETSID_PIPE + 'setTimeout(()=>{},60000);'],
    { timeoutMs: 15000 });
  assert.ok(Date.now() - started < 40000, 'timeout settled promptly');
  assert.equal(r.timedOut, true);
  const m = r.out.match(/GPID (\d+)/);
  assert.ok(m, `grandchild pid reported before timeout: ${r.out}`);
  await assertDead(Number(m[1]));
});

test('cap honesty: stderr cap is reported via errTruncated, never silent', async () => {
  const r = await runChild(process.execPath,
    ['-e', 'process.stderr.write("e".repeat(50000))'],
    { timeoutMs: 30000, maxErr: 1000 });
  assert.equal(r.errTruncated, true);
  assert.equal(r.err.length, 1000);
  const small = await runChild(process.execPath, ['-e', 'console.error("ok")'],
    { timeoutMs: 30000, maxErr: 1000 });
  assert.equal(small.errTruncated, false);
});

test('job claim: single active job, owner-only release, freed on failure/cancel', async () => {
  const claim = new JobClaim();
  const first = claim.claim('backup');
  assert.ok(first);
  assert.equal(claim.claim('restore'), null, 'second claim refused while busy');
  assert.equal(claim.release({ kind: 'backup' }), false, 'foreign token cannot release');
  assert.equal(claim.busy, true);
  assert.equal(claim.cancelActive(), true);
  assert.equal(first.cancelled, true);
  assert.equal(claim.release(first), true);
  assert.equal(claim.busy, false);
  await assert.rejects(claim.run('verify', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(claim.busy, false, 'claim released on failure');
  const running = claim.run('backup', () => new Promise(r => setTimeout(() => r(42), 50)));
  await assert.rejects(claim.run('prune', async () => 1),
    e => e.code === 'JOB_BUSY' && /already running/.test(e.message));
  assert.equal(await running, 42);
  assert.equal(claim.busy, false, 'claim released on completion');
});

test('signature guard (static): tables skip unchanged rebuilds, preserve focus/checked/scroll', () => {
  const app = read('app.js');
  assert.match(app, /const tableSignatures = new Map\(\)/);
  assert.match(app, /if \(tableSignatures\.get\(key\) === signature && container\.childElementCount\) return false;/,
    'unchanged signature skips the rebuild entirely');
  assert.match(app, /active\.focus|next\.focus\(\{ preventScroll: true \}\)/,
    'focus restored to the matching control after a changed rebuild');
  assert.match(app, /checked\.set\(focusKey\(cb\), cb\.checked\)/, 'checked state captured');
  assert.match(app, /window\.scrollTo\(window\.scrollX, scrollY\)/, 'scroll restored');
  for (const key of ['processes', 'services', 'startup'])
    assert.match(app, new RegExp(`renderTableGuarded\\('${key}'`), `${key} table is guarded`);
});

test('silent caps (static): every capped list carries a truncated flag + UI notice', () => {
  const main = read('main.js'), app = read('app.js');
  for (const flag of ['foldersTruncated', 'largestTruncated', 'sizesTruncated',
    'upgradableTruncated', 'commandTruncated'])
    assert.match(main, new RegExp(flag), `main returns ${flag}`);
  assert.match(main, /return \{ rows: shown, total: sorted\.length, limit: 120, truncated:/,
    'processes cap flagged with total');
  assert.match(main, /truncated: allLines\.length > 120/, 'journal cap flagged');
  assert.match(main, /truncated: stack\.length > 0/, 'node size walk cap flagged');
  for (const notice of ['truncatedNotice(shown.length, filtered.length, 250',
    'truncatedNotice(shown.length, filtered.length, 80',
    'd.foldersTruncated', 'd.largestTruncated', 'pkgs.upgradableTruncated', 'logs.truncated'])
    assert.ok(app.includes(notice), `UI notice for ${notice}`);
});

test('job claims (static): main claims before consuming the cleaner plan', () => {
  const main = read('main.js');
  const exec = main.slice(main.indexOf('async function executePlan'));
  assert.ok(exec.indexOf("jobClaim.run('cleaning'") < exec.indexOf('plans.delete(planId)'),
    'busy refusal cannot consume the single-use plan');
  for (const kind of ['cleaning', 'service action', 'startup change', 'ending a process'])
    assert.ok(main.includes(`jobClaim.run('${kind}'`), `${kind} is claimed in main`);
  assert.match(main, /getRunning: \(\) => jobClaim\.busy \|\| children\.size > 0/);
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.build.files.includes('job-claim.js'), 'job-claim.js is packaged');
  assert.ok(pkg.build.files.includes('run-child.js'), 'run-child.js is packaged');
});

test('quit cleanup (static): back-law tree kill reaches setsid escapees', () => {
  const backLaw = read('back-law.js'), runChildSrc = read('run-child.js');
  assert.match(runChildSrc, /child\._arjKillTree = signal => killChildTree\(child, signal\)/);
  assert.match(backLaw, /child\._arjKillTree\(signal\)/);
  assert.match(runChildSrc, /findPipeHolders/, 'pipe holders tracked for escapees');
  assert.match(runChildSrc, /collectDescendants/, 'descendants tracked before kill');
  assert.match(runChildSrc, /_arjHardSettle/, 'hard-settle promise after kill');
});
