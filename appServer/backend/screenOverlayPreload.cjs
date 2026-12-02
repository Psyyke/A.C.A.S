const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenOverlay', {
    onSnapshot: callback => ipcRenderer.on('screenOverlaySnapshot', (_event, snapshot, renderId) => {
        try { callback(snapshot); }
        catch(error) {
            ipcRenderer.send('screenOverlayRenderFailed', renderId, error?.message || String(error));
            return;
        }
        ipcRenderer.send('screenOverlayRendered', renderId);
    })
});
