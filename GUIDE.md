# SystemForge User Guide

Version 1.0.2. Download: https://github.com/ARJ-CODEX/systemforge/releases

SystemForge by A.R.J is a native Ubuntu/Linux desktop application for system
health, safe cleaning, disk analysis, services, startup applications,
processes, journal warnings, and package state.
Official GitHub: https://github.com/ARJ-CODEX

## Setup

1. Download the AppImage or .deb release asset.
2. Verify it against `SHA256SUMS` (`sha256sum -c SHA256SUMS`).
3. Run the AppImage (make it executable first if needed) or install the .deb.
4. No account, network connection, or API key is required. Everything runs
   locally and offline.

Builds are unsigned; verify the checksum from the official release.

## Overview

Live health score (0–100), processor, memory, root disk, swap, battery,
temperature, load average, uptime, failed services, and every filesystem.
Viewing never changes anything. Use **Scan for cleanup** to jump to Cleaner.

## Cleaner

1. SystemForge scans application cache, thumbnail cache, trash, the user
   journal, and the package cache.
2. Select items and review their exact paths and sizes.
3. **Clean selected** shows a confirmation with the exact list. Nothing is
   removed before you confirm, and the internal cleaning plan expires after
   five minutes.

Safety rules: only allowlisted paths under your home cache/trash can be
removed, symbolic links are refused, and paths outside the allowlist are
blocked in the main process even if the interface is tampered with. Journal
vacuum keeps the last 7 days. Package-cache cleaning asks for administrator
approval through the system prompt. Cache folders are rebuilt by applications
as needed; emptying trash is permanent.

## Disk

Home folders ranked by size plus the largest files, measured by the bundled
Rust scanner. If the scanner is unavailable, folder sizes use a Node
fallback and the largest-file list reports that it is unavailable instead
of showing an empty list. Symbolic links are never followed. This view is
read-only.

## Services

Switch between system and user services, filter by text, or show failed only.
Start, stop, restart, enable, and disable each ask for confirmation; system
changes use the administrator prompt. If a service keeps failing, check Logs.

## Startup

Login applications from the standard autostart folders. Enabling or disabling
writes a user override in `~/.config/autostart`; system entries are never
edited, so changes are reversible.

## Processes

Busiest processes by lifetime processor share and memory. **End** sends a
polite termination signal, only for your own processes, after confirmation.
Unsaved work in that process may be lost.

## Logs and packages

Recent user-journal warnings, installed Debian/Snap/Flatpak counts, and
packages with upgrades from the local package lists. Install upgrades with
your system software updater; SystemForge never installs or removes packages.

## Data safety

SystemForge stores only the reduce-motion preference locally. It sends no
telemetry and makes no network connections. Cleaning is the only destructive
feature and it is preview-first with explicit confirmation.

## Troubleshooting

- **A service action fails** — the service may be masked or depend on another
  unit; check the journal warnings in Logs.
- **Administrator prompt cancelled** — nothing was changed; retry when ready.
- **Disk scan is slow on huge homes** — the Rust scanner skips unreadable
  folders and never follows links; very large trees still take time.
- **No battery/temperature shown** — the hardware does not expose those
  sensors to Linux; the cards are simply omitted from the summary line.

## Platform notes

Built for Ubuntu and other systemd-based Linux desktops (x86_64). AppImage
needs FUSE or `--appimage-extract-and-run`; the .deb installs system
libraries through your package manager.

## Support and Pro

The free version is fully useful. A Pro license-key path and sponsor/crypto
gateway are prepared but inactive until A.R.J publishes official details; no
checkout or wallet address is shown before then.

## Contributor credit

A verified bug reporter may opt in to be credited by chosen display name and
GitHub profile as a development contributor. A.R.J remains the owner.

## Closing the app and unsaved changes

Closing the SystemForge window always asks Stay or Exit first, so the app never closes by accident from its main screen. The question is stronger when there are unsaved changes or work is running, and choosing Stay leaves everything untouched. Moving between views is immediate. After you confirm Exit, SystemForge stops its own helper processes and waits for cleanup, so no zombie or orphaned processes are left behind. Your saved data and settings are preserved.
