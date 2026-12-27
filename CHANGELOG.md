# Changelog

## 1.0.4 — 2026-12-27

- Removed the redundant author label from the interface; the A.R.J link
  icons and © A.R.J remain in the menu footer.
- Existing settings and user data are preserved.

## 1.0.3 — 2026-12-26

- A.R.J link icons in the app menu: GitHub, the A.R.J apps home and the coffee donate icon, with © A.R.J below them.
- No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.2

- Deep hardening: process-group cleanup so helper grandchildren cannot hang
  or outlive the app, strict CSP meter rendering, cleaner realpath/symlink
  rechecks with verified deletion, corrupt-input parser guards, modal and
  stale-view guards, and overflow checks at multiple sizes and font scales.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

## 1.0.1

- Back law: closing the SystemForge window now asks Stay / Exit first, with
  stronger wording when unsaved changes or a running operation would be
  lost. Internal Back/navigation stays immediate unless unsaved data or a
  running operation is at stake, then it asks with clear options.
- Confirmed exit runs cleanup and waits for helper processes to end, so
  no zombie or orphaned processes remain. Saved data/config preserved.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.


## 1.0.0

- Initial release by A.R.J.
- Live health overview with score, processor, memory, disk, battery,
  temperature, load, uptime, and failed services.
- Preview-first safe cleaner with allowlisted paths, expiring plans, and
  explicit confirmation.
- Disk analysis with a bundled Rust scanner and Node fallback.
- System/user service management with confirmation and administrator prompt.
- Startup application toggles via user overrides.
- Process view with own-process termination.
- Journal warnings and package state.
- Complete in-app guide, reduced-motion support, hamburger menu.
