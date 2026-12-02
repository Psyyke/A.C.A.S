import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('aiAPI', {
	getSettings: () => ipcRenderer.invoke('getAISettings'),
	getStatus: () => ipcRenderer.invoke('getAIStatus'),
	pickFile: (kind, title) => ipcRenderer.invoke('pickAIFile', kind, title),
	start: settings => ipcRenderer.invoke('startAI', settings),
	stop: () => ipcRenderer.invoke('stopAI'),
	cancel: () => ipcRenderer.invoke('cancelAISetup'),
	onStatus: callback => ipcRenderer.on('aiStatus', (_event, status) => callback(status))
});

contextBridge.exposeInMainWorld('engineAPI', {
	killAllEngines: () => ipcRenderer.invoke('killAllEngines'),
	killEngine: (identifierObj) => ipcRenderer.invoke('killEngine', identifierObj),
    clearCache: () => ipcRenderer.invoke('clearCache'),
	getSavedEngines: () => ipcRenderer.invoke('getSavedEngines'),
	sendManualUciToEngine: (cmd, identifierObj) => ipcRenderer.invoke('sendManualUciToEngine', cmd, identifierObj),
	addEngine: (fileInfo, title) => ipcRenderer.invoke('addEngine', fileInfo, title),
	addDroppedEngine: filePath => ipcRenderer.invoke('addDroppedEngine', filePath),
	removeEngine: (enginePath) => ipcRenderer.invoke('removeEngine', enginePath),
	renameEngine: (enginePath, title) => ipcRenderer.invoke('renameEngine', enginePath, title),
	reorderEngines: paths => ipcRenderer.invoke('reorderEngines', paths),
	onRenderEngineGrid: (callback) => ipcRenderer.on('renderEngineGrid', (event, data) => callback(data)),
	onAddConsoleView: (callback) => ipcRenderer.on('addConsoleView', (event, data) => callback(data)),
	onRemoveConsoleView: (callback) => ipcRenderer.on('removeConsoleView', (event, data) => callback(data)),
	onRefreshEngineCards: (callback) => ipcRenderer.on('refreshEngineCards', (event, data) => callback(data)),
	onLog: (callback) => ipcRenderer.on('log', (event, data) => callback(data))
});

contextBridge.exposeInMainWorld('serverAPI', {
	onListening: (callback) => ipcRenderer.on('serverListening', (event, data) => callback(data)),
	onClientChange: (callback) => ipcRenderer.on('serverClientChange', (event, data) => callback(data)),
	onUnauthorized: (callback) => ipcRenderer.on('serverUnauthorized', (event, data) => callback(data)),
	sendEnginesList: () => ipcRenderer.invoke('sendEnginesList'),
	getPort: () => ipcRenderer.invoke('getServerPort'),
	setPort: port => ipcRenderer.invoke('setServerPort', port),
	getHardwareAcceleration: () => ipcRenderer.invoke('getHardwareAcceleration'),
	setHardwareAcceleration: enabled => ipcRenderer.invoke('setHardwareAcceleration', enabled),
	getOverlayDither: () => ipcRenderer.invoke('getOverlayDither'),
	setOverlayDither: enabled => ipcRenderer.invoke('setOverlayDither', enabled)
});

contextBridge.exposeInMainWorld('independentAPI', {
	getMode: () => ipcRenderer.invoke('getIndependenceMode'),
	setMode: enabled => ipcRenderer.invoke('setIndependenceMode', enabled),
	getEngine: () => ipcRenderer.invoke('getIndependentEngine'),
	selectEngine: engineId => ipcRenderer.invoke('selectIndependentEngine', engineId),
	getSettings: engineId => ipcRenderer.invoke('getIndependentSettings', engineId),
	getDynamicState: engineId => ipcRenderer.invoke('getIndependentDynamicState', engineId),
	setDynamicCurve: (engineId, key, curve) => ipcRenderer.invoke('setIndependentDynamicCurve', engineId, key, curve),
	getDynamicAssets: () => ipcRenderer.invoke('getIndependentDynamicAssets'),
	onDynamicContext: callback => ipcRenderer.on('independentDynamicContext', (_event, state) => callback(state)),
	onSpeech: callback => ipcRenderer.on('independentSpeech', (_event, state) => callback(state)),
	setSettings: (engineId, settings) => ipcRenderer.invoke('setIndependentSettings', engineId, settings),
	resetSettings: engineId => ipcRenderer.invoke('resetIndependentSettings', engineId),
	exportConfig: engineId => ipcRenderer.invoke('exportIndependentConfig', engineId),
	importConfig: engineId => ipcRenderer.invoke('importIndependentConfig', engineId),
	testWebhook: engineId => ipcRenderer.invoke('testIndependentWebhook', engineId),
	getTranslations: language => ipcRenderer.invoke('getIndependentTranslations', language),
	getOptions: engineId => ipcRenderer.invoke('getIndependentOptions', engineId),
	setOption: (engineId, name, value) => ipcRenderer.invoke('setIndependentOption', engineId, name, value),
	release: engineId => ipcRenderer.invoke('releaseIndependentEngine', engineId),
	pickFile: (engineId, kind) => ipcRenderer.invoke('pickIndependentFile', engineId, kind),
	clearFile: (engineId, kind) => ipcRenderer.invoke('clearIndependentFile', engineId, kind),
	getShortcuts: () => ipcRenderer.invoke('getIndependentShortcuts'),
	getHidden: () => ipcRenderer.invoke('getIndependentHidden'),
	onVisibility: callback => ipcRenderer.on('independentVisibility', (_event, state) => callback(state)),
	setShortcuts: shortcuts => ipcRenderer.invoke('setIndependentShortcuts', shortcuts)
});

contextBridge.exposeInMainWorld('fileAPI', {
	pickFile: async (title, filesLabel) => {
		const filePath = await ipcRenderer.invoke('pickFile', title, filesLabel);
		return filePath;
	},
	getPathForFile: file => webUtils.getPathForFile(file)
});

contextBridge.exposeInMainWorld('toastAPI', {
	onMessage: (callback) => ipcRenderer.on('toast', (event, data) => callback(data))
});

contextBridge.exposeInMainWorld('electronAPI', {
	ready: () => ipcRenderer.invoke('serverUIReady'),
	getTermsAccepted: () => ipcRenderer.invoke('getTermsAccepted'),
	acceptTerms: () => ipcRenderer.invoke('acceptTerms'),
	declineTerms: () => ipcRenderer.invoke('declineTerms'),
	getVersion: () => ipcRenderer.invoke('getAppVersion'),
	getCredits: () => ipcRenderer.invoke('getCredits'),
	openChromiumNotices: () => ipcRenderer.invoke('openChromiumNotices'),
	getAlwaysOnTop: () => ipcRenderer.invoke('getAlwaysOnTop'),
	setAlwaysOnTop: enabled => ipcRenderer.invoke('setAlwaysOnTop', enabled),
	openExternal: (url) => ipcRenderer.invoke('openExternal', url)
});
