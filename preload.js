'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('systemForge', {
  reportExitState: state => { ipcRenderer.invoke('back-law:state', state).catch(() => {}); },
  snapshot: () => ipcRenderer.invoke('sf:snapshot'),
  cleanerScan: () => ipcRenderer.invoke('sf:cleaner-scan'),
  cleanerPlan: items => ipcRenderer.invoke('sf:cleaner-plan', { items }),
  cleanerExecute: planId => ipcRenderer.invoke('sf:cleaner-execute', { planId }),
  diskScan: () => ipcRenderer.invoke('sf:disk-scan'),
  services: scope => ipcRenderer.invoke('sf:services', { scope }),
  serviceAction: (scope, unit, action) => ipcRenderer.invoke('sf:service-action', { scope, unit, action }),
  startup: () => ipcRenderer.invoke('sf:startup'),
  startupToggle: (file, enabled) => ipcRenderer.invoke('sf:startup-toggle', { file, enabled }),
  processes: () => ipcRenderer.invoke('sf:processes'),
  processKill: (pid, startTicks) => ipcRenderer.invoke('sf:process-kill', { pid, startTicks }),
  logs: () => ipcRenderer.invoke('sf:logs'),
  packages: () => ipcRenderer.invoke('sf:packages'),
  openHome: () => ipcRenderer.invoke('sf:open-home'),
});
