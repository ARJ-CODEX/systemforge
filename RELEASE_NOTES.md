# SystemForge 1.0.2

Hardening release by A.R.J. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

## Downloads

- `SystemForge-1.0.2-linux-x86_64.AppImage` — portable AppImage (x86_64)
- `SystemForge-1.0.2-linux-amd64.deb` — Debian/Ubuntu package (amd64)
- `SHA256SUMS` — verify downloads with `sha256sum -c SHA256SUMS`

Builds are unsigned; no trusted Linux signing identity is claimed. Verify
the checksum from the official release before installing.

## Highlights

- Live health score, processor, memory, storage, battery, temperature,
  load, uptime, failed services, and filesystems.
- Preview-first safe cleaner: allowlisted user cache, thumbnail, and trash
  paths only, exact-item confirmation, expiring plans, symbolic links
  refused, and every cleaned item verified gone.
- Disk analysis with a bundled Rust scanner and automatic Node fallback.
- System and user service management with confirmation; system changes use
  the administrator prompt.
- Startup application toggles via reversible user overrides.
- Process view with own-process termination after confirmation.
- User-journal warnings and package/upgrade state. No packages are
  installed or removed by SystemForge.
- Closing asks Stay / Exit first; confirmed exit cleans up helper
  processes as a whole process group, leaving no zombie or orphaned
  processes. Saved data and settings are preserved.
- Complete in-app guide, reduced-motion support, and smooth animations.
  Fully offline; no telemetry.

## License

Proprietary A.R.J License.

---

# SystemForge 1.0.1

Back-law release by A.R.J. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

- Closing the window now asks Stay / Exit first, with stronger wording when
  unsaved changes or a running operation would be lost.
- Internal Back/navigation is immediate unless unsaved data or a running
  operation is at stake, then it asks with clear Keep/Discard options.
- A confirmed exit runs cleanup and waits for helper processes to end, so
  no zombie or orphaned processes remain. Saved data and settings are
  preserved.

- Similar-bugs audit fixes: meter bars now render at their real width under the strict CSP (CSSOM custom property, no inline styles), helper processes are killed as a whole process group so no grandchild can hang or outlive the app, cleaner deletion re-checks resolved paths so symlinks cannot redirect it outside the allowlist, and every cleaned item is verified gone.

---

# SystemForge 1.0.0

Ubuntu system health and care by A.R.J.
Official GitHub: https://github.com/ARJ-CODEX

## Downloads

- `SystemForge-1.0.0-linux-x86_64.AppImage` — portable AppImage (x86_64)
- `SystemForge-1.0.0-linux-amd64.deb` — Debian/Ubuntu package (amd64)
- `SHA256SUMS` — verify downloads with `sha256sum -c SHA256SUMS`

Builds are unsigned; no trusted Linux signing identity is claimed. Verify
the checksum from the official release before installing.

## Features

- Live health score, processor, memory, storage, battery, temperature,
  load, uptime, failed services, and filesystems.
- Preview-first safe cleaner: allowlisted user cache, thumbnail, and trash
  paths only, exact-item confirmation, expiring cleaning plans, symbolic
  links refused.
- Disk analysis with a bundled Rust scanner (measured 15–50x faster than
  the Node fallback, which remains automatic if needed).
- System and user service management with confirmation; system changes use
  the administrator prompt.
- Startup application toggles via reversible user overrides.
- Process view with own-process termination after confirmation.
- User-journal warnings and package/upgrade state. No packages are
  installed or removed by SystemForge.
- Complete in-app guide, hamburger menu, smooth animations, and
  reduced-motion support. Fully offline; no telemetry.

## License

Proprietary A.R.J License.
