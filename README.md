# SystemForge

Ubuntu system health and care by A.R.J. A native Linux desktop application
(AppImage and .deb) with a live health score, a preview-first safe cleaner,
disk analysis powered by a bundled Rust scanner, service and startup
management, process view, journal warnings, and package state.

![SystemForge overview](docs/screenshot.png)

## Highlights

- **Overview** — health score, processor, memory, storage, battery,
  temperature, load, uptime, failed services, filesystems.
- **Cleaner** — scan first, review the exact list, then confirm. Only
  allowlisted user cache, thumbnail, and trash paths can be removed;
  symbolic links are refused; cleaning plans expire after five minutes.
- **Disk** — home folders and largest files, measured by the Rust scanner;
  folder sizes fall back to Node if the scanner is unavailable, and the
  largest-file list says so instead of showing an empty list. Read-only.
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

## Support and Pro

SystemForge is free to use. A Pro license-key path is prepared, but no Pro
checkout is configured yet. To support A.R.J, use the coffee icon in the
app, which opens the official donate page: https://arj-donate.pages.dev.

## License

Proprietary A.R.J License. See [LICENSE](LICENSE).

## Contributor credit

A verified bug reporter may opt in to be credited by chosen display name and
GitHub profile as a development contributor. A.R.J remains the owner. See
[CONTRIBUTING.md](CONTRIBUTING.md) and [CONTRIBUTORS.md](CONTRIBUTORS.md).

## Version 1.0.4 — interface label cleanup

The redundant author label has been removed from the interface. The three
circular A.R.J link icons (GitHub, A.R.J apps home, and the coffee donate
icon) remain in the menu footer above © A.R.J. Existing settings and user
data are preserved.

Download SystemForge 1.0.4 (AppImage or .deb, Linux x86_64, unsigned) from the official releases page:
https://github.com/ARJ-CODEX/systemforge/releases — verify your download against the published `SHA256SUMS` before installing.

## Version 1.0.3 — A.R.J links

The app menu carries the A.R.J link icons — GitHub, the A.R.J apps home and the coffee donate icon — with © A.R.J below them.

Download SystemForge 1.0.3 (AppImage or .deb, Linux x86_64, unsigned) from the official releases page:
https://github.com/ARJ-CODEX/systemforge/releases — verify your download against the published `SHA256SUMS` before installing.

## Version 1.0.2 — hardening and reliability

Closing the SystemForge window always asks **Stay** or **Exit** first, so the
app never closes by accident from its main screen. The question is
stronger when there are unsaved changes or work is running, and choosing
Stay leaves everything untouched. Internal Back/navigation is immediate
unless unsaved data or a running operation would be lost. Moving between views is immediate.
After you confirm Exit, SystemForge stops its own helper processes and waits
for cleanup, so no zombie or orphaned processes are left behind. Saved
data and settings are preserved.

Download SystemForge 1.0.2 (AppImage or .deb, Linux x86_64, unsigned) from
the official releases page:
https://github.com/ARJ-CODEX/systemforge/releases — verify your download
against the published `SHA256SUMS` before installing.
