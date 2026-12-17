# Lessons — SystemForge

Owner: A.R.J. Recorded during the 1.0.0 build (2026-12-16).

## Mistakes, risks, and solutions

- **A cleaner is a deletion tool; treat the renderer as hostile.**
  Solution: cleaning targets are validated against a home allowlist in the
  main process (`isSafeCleanTarget`), the allowlist roots themselves and the
  home directory are refused, symbolic links are refused at execution time,
  and execution requires a short-lived plan token created from the reviewed
  list. A tampered interface cannot widen the blast radius.
- **Confirmation must show the exact items, not a summary count.**
  Solution: the modal lists every selected item with its size before the
  plan is created.
- **Node directory walking is too slow for a disk analyzer.**
  Measured 4.8–10.5 s vs 0.16–0.71 s for the Rust scanner on the same
  14,785-file tree with identical results. Solution: bundle the Rust
  scanner, keep Node as fallback. See `RUST_ASSESSMENT.md`.
- **Startup toggles must not edit system files.**
  Solution: write a user override in `~/.config/autostart` with
  `Hidden`/`X-GNOME-Autostart-enabled`, per the freedesktop autostart
  specification; reversible and privilege-free.
- **Service names and PIDs from the interface are injection surfaces.**
  Solution: strict unit-name regex, action allowlist, `execFile`-style spawn
  without a shell, PID range/self checks, and own-UID verification before
  any signal.
- **Child processes must not outlive the app.**
  Solution: every spawned command is tracked, timed out, and killed on
  quit; single-instance lock prevents duplicate windows.
- **Process CPU from a single snapshot is lifetime average, not instant.**
  Solution: label it honestly in the interface instead of faking a live
  percentage.
- **Packaged smoke tests must not write into the asar archive.**
  The first packaged run failed with ENOTDIR writing a screenshot under
  `resources/app.asar/docs`. Solution: smoke artifacts go to the OS temp
  directory when packaged, and screenshot writes never fail the run.
- **Bind mounts pollute the filesystem list** (`/etc/hosts` at 100%).
  Solution: filter pseudo/bind mount prefixes in the df parser.
- **electron-builder deb compression is not configurable via
  `deb.compression`/`fpmOptions` in this version** (schema rejection).
  Solution: keep the default xz and budget build time under CPU contention.

## Back law (2026-12-17)

- **Lesson:** SystemForge closed its window with no Stay/Exit question, so a stray
  close could discard unsaved work or stop a running operation silently, and
  child-process cleanup on quit was fire-and-forget.
- **Fix:** the main process intercepts window `close` (`back-law.js`),
  asks Stay / Exit (stronger wording when the renderer reports unsaved
  changes or running work, or the main process knows work is running), and
  after a confirmed Exit runs cleanup and awaits it (SIGTERM, bounded wait,
  then SIGKILL for survivors) so no zombie/orphaned processes remain.
  Internal Back/navigation is immediate unless unsaved data or a running
  operation would be lost. Smoke/simulation runs bypass the prompt.
- **Reuse:** keep the renderer dirty/running report honest whenever a new
  editor or long operation is added, and cover the guard with
  `tests/back-law.test.mjs`.

## Similar-bugs audit (2026-12-17)

- **CSP `style-src 'self'` silently blocks inline `style="width:…%"`.**
  Meter bars rendered at full width regardless of value, and other inline
  styles were dropped. Fix: bar values travel in `data-pct` and are applied
  through CSSOM as a `--pct` custom property; layout styles became classes.
  Never weaken the CSP to `unsafe-inline` for this.
- **Settling a spawn wrapper only on `close` hangs on grandchildren.**
  A grandchild inheriting stdout/stderr keeps `close` from firing, and
  killing only the direct child orphans it. Fix: `run-child.js` spawns a
  process-group leader, kills the whole group on timeout/quit, and settles
  shortly after `exit` if pipes are still held. Regression tests spawn a
  real grandchild holding the pipes.
- **Lexical path checks cannot see symlinked ancestors.** A symlinked
  `~/.cache` component could redirect cleaner deletion outside the
  allowlist. Fix: `realpath` the target and home and re-run the allowlist
  check on resolved paths before deleting; verify every cleaned item is
  actually gone afterwards. Startup toggles likewise refuse a symlinked
  autostart directory and write atomically via a unique temp file.

## Visual overflow audit (2026-12-17)

- **Long hostnames/users/paths overflowed cards and modals (2026-12-17 overflow audit).**
  Hostile seeded data (unbroken 66-char labels, long paths, oversized counts)
  at 800x600/1024x768/1280x800 and 22px root font showed the hero hostname,
  the "Signed in as" card, and confirmation-modal text escaping their frames
  (20/65 checks failed). Solution: `overflow-wrap:anywhere` on card/modal
  text, `min-width:0` on grid/hero/cat-head children, hero text column
  `flex:1 1 260px`. Regression harness: `tools/ui-overflow.js` +
  `tools/ui-stub-preload.js` (all 65 checks pass after the fix).

## Defect fixes (2026-12-17): focus, caps, job claims, setsid escapees

- **Table re-render destroyed focus.** Process auto-refresh and service/
  startup filtering rebuilt the table body every time, dropping a focused
  End/action button and scroll position. Fix: signature guards
  (`renderTableGuarded`) skip unchanged rebuilds and preserve
  focus/checked/scroll across changed ones, as in GameBoostForge.
- **Silent caps lied by omission.** Processes (120), services output,
  disk folders (30) / largest files (25), upgradable packages (100),
  journal lines (120), command text (240), the Node size-walk guard, and
  stderr capture now return explicit `truncated` flags with totals, and
  the UI shows a notice wherever a list is capped.
- **Renderer disabling buttons is not a busy guard.** Mutating operations
  now claim a single-active-job slot in the main process
  (`job-claim.js`) before any plan token is consumed; a busy refusal
  leaves the preview usable, and the claim is released by its owner on
  completion or failure.
- **setsid grandchildren escape the process group.** `run-child.js` now
  tracks descendant PIDs with start times (cheap task-children polling
  plus a full /proc scan at kill time) and finds pipe/socket holders by
  the exact stdio inode captured from `/proc/<child>/fd/1,2` at spawn
  (Node stdio channels are socketpairs, so our end's inode differs).
  Timeout/cancel/quit kill the group, tracked descendants, and holders,
  then hard-settle the promise. Real-spawn tests cover a setsid
  grandchild holding the pipes after parent exit, a setsid grandchild
  without pipes on cancel, and timeout. Not verified on real Ubuntu
  hardware; this VM's /proc and socketpair behaviour only.
