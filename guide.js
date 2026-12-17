'use strict';
window.SF_GUIDE = [
  ['Overview', 'Live health score, processor, memory, storage, battery, temperature, load, uptime, and failed services. Refresh any time; nothing is changed by viewing.'],
  ['Cleaner', 'Scan first. Review every selected item and its size, then confirm. Only allowlisted user cache, thumbnail, and trash paths can be removed. Symbolic links are refused. Journal vacuum keeps 7 days. Package-cache cleaning asks for administrator approval through the system prompt.'],
  ['Disk', 'Home folders and the largest files, measured by the bundled Rust scanner with a Node fallback. This view is read-only; use Cleaner or your file manager to remove anything.'],
  ['Services', 'System and user services with active and enabled state. Failed services are shown first. Every start, stop, restart, enable, or disable asks for confirmation; system changes use the system administrator prompt.'],
  ['Startup', 'Login applications from the standard autostart folders. Toggling writes a user override, so system entries are never edited.'],
  ['Processes', 'Your busiest processes by lifetime processor share and memory. Ending a process sends a polite termination signal and only works for your own processes.'],
  ['Logs and packages', 'Recent user-journal warnings, installed package counts, and available package upgrades from the local package lists. SystemForge never installs or removes packages.'],
  ['Safety', 'No shell commands are accepted from the interface. Every action is validated in the main process, destructive actions need an explicit confirmation, and cleaning plans expire after five minutes.'],
  ['Support and Pro', 'SystemForge is free to use. A Pro and sponsor path is prepared in the Support view; no checkout or wallet is active until A.R.J publishes official details.'],
  ['Contributor credit', 'A verified bug reporter may opt in to be credited by chosen display name and GitHub profile as a development contributor. A.R.J remains the owner. Official GitHub: https://github.com/ARJ-CODEX'],
  ['Closing the app and unsaved changes', 'Closing the SystemForge window always asks Stay or Exit first, so the app never closes by accident from its main screen. The question is stronger when there are unsaved changes or work is running, and choosing Stay leaves everything untouched. Moving between views is immediate. After you confirm Exit, SystemForge stops its own helper processes and waits for cleanup, so no zombie or orphaned processes are left behind. Your saved data and settings are preserved.'],
];
