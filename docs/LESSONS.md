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
