const { contextBridge, ipcRenderer } = require('electron');
const { INVOKE_METHODS, EVENTS } = require('./ipc-contract.cjs');

/**
 * The renderer API is generated from electron/ipc-contract.cjs — one channel
 * table shared with the wiring tests, so a method can never drift from the
 * channel it forwards to. Shapes match the old hand-written preload exactly:
 * invoke methods pass arguments through, event methods take a payload
 * callback and return an unsubscribe closure.
 */
const api = {};

for (const [method, channel] of Object.entries(INVOKE_METHODS)) {
    api[method] = (...args) => ipcRenderer.invoke(channel, ...args);
}

for (const [method, channel] of Object.entries(EVENTS)) {
    if (method.startsWith('_')) continue; // legacy channels handled below
    api[method] = (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on(channel, listener);
        return () => ipcRenderer.removeListener(channel, listener);
    };
}

// 'log' keeps the raw-callback pair the App uses (it stores the callback
// identity to remove it later, rather than an unsubscribe closure).
api.onLog = (callback) => ipcRenderer.on('log', callback);
api.removeLogListener = (callback) => ipcRenderer.removeListener('log', callback);

contextBridge.exposeInMainWorld('electronAPI', api);
