const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenOverlay', {
    onPointer: callback => ipcRenderer.on('screenOverlayPointer', (_event, square) => callback(square)),
    resultFinished: id => ipcRenderer.send('screenOverlayResultFinished', id),
    onSnapshot: callback => ipcRenderer.on('screenOverlaySnapshot', (_event, snapshot, renderId) => {
        try { callback(snapshot); }
        catch(error) {
            ipcRenderer.send('screenOverlayRenderFailed', renderId, error?.message || String(error));
            return;
        }
        ipcRenderer.send('screenOverlayRendered', renderId);
    })
});
