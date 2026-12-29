"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const electronAPI = {
    isElectron: true,
    platform: process.platform,
    window: {
        toggleAlwaysOnTop: () => electron_1.ipcRenderer.invoke('window:toggle-always-on-top'),
        getAlwaysOnTop: () => electron_1.ipcRenderer.invoke('window:get-always-on-top'),
        toggleShortcut: (enabled) => electron_1.ipcRenderer.invoke('window:toggle-shortcut', enabled),
        getShortcutEnabled: () => electron_1.ipcRenderer.invoke('window:get-shortcut-enabled'),
        minimize: () => electron_1.ipcRenderer.invoke('window:minimize'),
        toggleMaximize: () => electron_1.ipcRenderer.invoke('window:toggle-maximize'),
        close: () => electron_1.ipcRenderer.invoke('window:close'),
        show: () => electron_1.ipcRenderer.invoke('window:show'),
        openExternal: (url) => electron_1.ipcRenderer.invoke('window:open-external', url),
        onAlwaysOnTopChanged: (callback) => {
            const handler = (_event, value) => callback(value);
            electron_1.ipcRenderer.on('window:always-on-top-changed', handler);
            return () => electron_1.ipcRenderer.removeListener('window:always-on-top-changed', handler);
        },
    },
    updater: {
        getAppVersion: () => electron_1.ipcRenderer.invoke('updater:get-app-version'),
        getReleasesUrl: () => electron_1.ipcRenderer.invoke('updater:get-releases-url'),
        checkForUpdates: () => electron_1.ipcRenderer.invoke('updater:check'),
        downloadUpdate: () => electron_1.ipcRenderer.invoke('updater:download'),
        quitAndInstall: () => electron_1.ipcRenderer.invoke('updater:quit-and-install'),
        setAutoDownload: (enabled) => electron_1.ipcRenderer.invoke('updater:set-auto-download', enabled),
        getAutoDownload: () => electron_1.ipcRenderer.invoke('updater:get-auto-download'),
        onStatus: (callback) => {
            const handler = (_event, payload) => callback(payload);
            electron_1.ipcRenderer.on('updater:status', handler);
            return () => electron_1.ipcRenderer.removeListener('updater:status', handler);
        },
    },
};
electron_1.contextBridge.exposeInMainWorld('electronAPI', electronAPI);
