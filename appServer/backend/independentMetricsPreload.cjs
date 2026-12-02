const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('independentMetricsAPI', {
    onRequest(callback) {
        ipcRenderer.on('independentMetricsRequest', (_event, message) => callback(message));
    },
    result(message) { ipcRenderer.send('independentMetricsResult', message); }
});
