# SystemForge

Ubuntu system health and care by A.R.J. A native Linux desktop application
(AppImage and .deb) with a live health score, a preview-first safe cleaner,
disk analysis powered by a bundled Rust scanner, service and startup
management, process view, journal warnings, and package state.

Official GitHub: https://github.com/ARJ-CODEX

## Highlights

- **Overview** — health score, processor, memory, storage, battery,
  temperature, load, uptime, failed services, filesystems.
- **Cleaner** — scan first, review the exact list, then confirm. Only
  allowlisted user cache, thumbnail, and trash paths can be removed;
  symbolic links are refused; cleaning plans expire after five minutes.
- **Disk** — home folders and largest files, measured by the Rust scanner
  with an automatic Node fallback. Read-only.
- **Services** — system and user services, failed first; every change asks
  for confirmation and system changes use the administrator prompt.
- **Startup** — login applications; toggling writes a user override and never
  edits system entries.
- **Processes** — busiest processes; ending one is limited to your own
  processes and asks first.
- **Logs and packages** — recent user-journal warnings, package counts, and
  available upgrades from local lists. SystemForge never installs packages.

## Safety model

No shell commands are accepted from the interface. The renderer is sandboxed
with context isolation and no Node integration; every privileged action is a
named, validated IPC operation in the main process. Destructive actions need
an explicit confirmation showing the exact items.

## Install

Download the AppImage or .deb from the release assets, verify `SHA256SUMS`,
then run the AppImage or install the .deb with your package manager.
Builds are unsigned; no trusted Linux signing identity is claimed.

## Guide

See [GUIDE.md](GUIDE.md). The same guide is available inside the app.

## License

Proprietary A.R.J License. See [LICENSE](LICENSE).

## Contributor credit

A verified bug reporter may opt in to be credited by chosen display name and
GitHub profile as a development contributor. A.R.J remains the owner. See
[CONTRIBUTING.md](CONTRIBUTING.md) and [CONTRIBUTORS.md](CONTRIBUTORS.md).
