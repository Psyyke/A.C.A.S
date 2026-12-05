let database;
let ready;

function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('acas-browser-settings', 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore('values');
            request.result.createObjectStore('meta');
        };
        request.onsuccess = () => {
            request.result.onversionchange = () => request.result.close();
            resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Browser settings database is blocked'));
    });
}

function transaction(stores, mode, action) {
    return new Promise((resolve, reject) => {
        const tx = database.transaction(stores, mode, { durability: 'strict' });
        const request = action(tx);
        tx.oncomplete = () => resolve(request?.result);
        tx.onabort = () => reject(tx.error ?? new Error('Browser settings transaction was aborted'));
        tx.onerror = () => reject(tx.error);
    });
}

export function requestPersistentStorage() {
    navigator.storage?.persist?.().catch(error => {
        console.warn('Could not request persistent browser storage', error);
    });
}

// Keeps the browser copy current while the userscript is installed, so removing it later loses nothing.
function mirrorUserscriptValues() {
    const keys = [USERSCRIPT_SHARED_VARS.gmConfigKey, TOS_ACCEPTED_DB_KEY, 'acasGhostWelcomePending'];
    let queue = Promise.resolve();
    const mirror = key => {
        if(!keys.includes(key)) return;
        // Reading the latest value at run time keeps the newest one even when writes overlap.
        queue = queue.then(async () => {
            const value = await USERSCRIPT.getValue(key);
            if(value !== undefined)
                await transaction(['values'], 'readwrite', tx => tx.objectStore('values').put(value, key));
        }).catch(error => console.warn('Could not mirror settings to browser storage', error));
    };
    const base = window.USERSCRIPT;
    window.USERSCRIPT = {
        getValue: key => base.getValue(key),
        async setValue(key, value) {
            const result = await base.setValue(key, value);
            mirror(key);
            return result;
        },
        deleteValue: key => base.deleteValue(key),
        listValues: () => base.listValues(),
        getInfo: () => base.getInfo?.(),
        addValueChangeListener: base.addValueChangeListener
            ? (key, callback) => base.addValueChangeListener(key, callback) : undefined
    };
    for(const key of keys) {
        mirror(key);
        base.addValueChangeListener?.(key, () => mirror(key));
    }
}

async function initialize() {
    database = await openDatabase();
    if(window.isUserscriptActive) {
        const handoff = async () => {
            const pending = await transaction(['meta'], 'readonly', tx => tx.objectStore('meta').get('pendingHandoff'));
            if(pending) {
                const keys = await transaction(['values'], 'readonly', tx => tx.objectStore('values').getAllKeys());
                for(const key of keys) {
                    const value = await transaction(['values'], 'readonly', tx => tx.objectStore('values').get(key));
                    await USERSCRIPT.setValue(key, value);
                }
                await transaction(['meta'], 'readwrite', tx => tx.objectStore('meta').delete('pendingHandoff'));
            }
        };
        if(navigator.locks) await navigator.locks.request('acas-config', handoff);
        else await handoff();
        mirrorUserscriptValues();
        return;
    }

    const channel = new BroadcastChannel('acas-browser-settings');
    const listeners = new Map();
    const notify = key => {
        for(const callback of listeners.get(key) ?? []) callback(key);
    };
    channel.onmessage = event => notify(event.data);
    const write = async (key, value, remove = false) => {
        try {
            await transaction(['values', 'meta'], 'readwrite', tx => {
                tx.objectStore('meta').put(true, 'pendingHandoff');
                return remove ? tx.objectStore('values').delete(key) : tx.objectStore('values').put(value, key);
            });
            notify(key);
            channel.postMessage(key);
        } catch(error) {
            console.error('Could not save browser settings', error);
            toast.error(TRANS_OBJ?.screenOnly?.storageError ?? 'Could not save your settings\nCheck browser storage and try again', 8000);
            throw error;
        }
    };
    window.USERSCRIPT = {
        getValue: key => transaction(['values'], 'readonly', tx => tx.objectStore('values').get(key)),
        setValue: (key, value) => write(key, value),
        async updateValue(key, update) {
            await transaction(['values', 'meta'], 'readwrite', tx => {
                const store = tx.objectStore('values');
                const request = store.get(key);
                request.onsuccess = () => {
                    try {
                        const value = update(request.result);
                        store.put(value, key);
                        tx.objectStore('meta').put(true, 'pendingHandoff');
                    } catch(error) {
                        console.error('Could not update browser settings:', error);
                        tx.abort();
                    }
                };
                return request;
            });
            notify(key);
            channel.postMessage(key);
        },
        deleteValue: key => write(key, undefined, true),
        listValues: () => transaction(['values'], 'readonly', tx => tx.objectStore('values').getAllKeys()),
        getInfo: () => null,
        addValueChangeListener(key, callback) {
            if(!listeners.has(key)) listeners.set(key, new Set());
            listeners.get(key).add(callback);
        }
    };
    window.ACAS_SCREENSHARE_ONLY = true;
}

export function initializeStorage() {
    return ready ??= initialize();
}
