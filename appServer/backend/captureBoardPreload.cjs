const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('captureBoard', {
    selectSource: id => ipcRenderer.invoke('captureBoardSource', id),
    onRequest: callback => ipcRenderer.on('captureBoardRequest', (_event, request) => callback(request)),
    report: result => ipcRenderer.send('captureBoardResult', result)
});
