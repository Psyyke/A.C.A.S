import { initializePersonalityStudio } from './personalityStudio.js?v=personality-no-wrapped';
import { validateWorkspace } from './workspace.js';
import { settingHelp } from './help.js?v=wide-rates';

const $ = id => document.getElementById(id);
document.querySelector('.personality-intro a').addEventListener('click', () => {
    $('autofit-panel').open = true;
});
for(const cell of document.querySelectorAll('[data-personality-style-help]'))
    settingHelp(cell, cell, cell.dataset.personalityStyleHelp, undefined, { aboveElement:cell.closest('.personality-guide-card') });
let database;
let profile = null;
let storageReady = false;
let saveTimer = null;
let saveInFlight = null;
let workspaceBusy = false;
let restoringProfile = false;
const undo = [], redo = [];

function updateWorkspaceActions() {
    $('clear-all').disabled = !storageReady || workspaceBusy;
}

function showStorageError(message, error) {
    console.error('BookSmith personality storage:', error);
    $('storage-warning').textContent = message;
    $('storage-warning').hidden = false;
    $('saved-status').textContent = 'Not saved in this browser';
    updateWorkspaceActions();
}

function openDatabase() {
    return new Promise((resolve, reject) => {
        let request;
        try { request = indexedDB.open('A.C.A.S-BookSmith', 1); }
        catch(error) { reject(error); return; }
        request.onupgradeneeded = () => {
            if(!request.result.objectStoreNames.contains('state')) request.result.createObjectStore('state');
        };
        request.onsuccess = () => {
            database = request.result;
            database.onversionchange = () => {
                database.close();
                database = null;
                storageReady = false;
                showStorageError('Browser storage changed in another tab. Your personality changes may not be saved. Download a .pbin, then reload.', new Error('Storage version changed'));
            };
            resolve(database);
        };
        request.onerror = () => reject(request.error);
    });
}

function readWorkspace() {
    return new Promise((resolve, reject) => {
        const transaction = database.transaction('state');
        const request = transaction.objectStore('state').get('stack');
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
        transaction.onabort = () => reject(transaction.error);
    });
}

function emptyWorkspace() {
    const id = crypto.randomUUID();
    return {
        mode:'priority', orientation:'white', active:id,
        layers:[{ id, name:'My book', color:'#60aaa5', enabled:true, book:new Map() }]
    };
}

function writeProfile(next) {
    return new Promise((resolve, reject) => {
        let failure = null;
        const transaction = database.transaction('state', 'readwrite');
        const store = transaction.objectStore('state');
        const request = store.get('stack');
        request.onsuccess = () => {
            try {
                const workspace = request.result === undefined ? emptyWorkspace() : validateWorkspace(request.result);
                workspace.personality = structuredClone(next);
                store.put(workspace, 'stack');
            } catch(error) {
                failure = error;
                transaction.abort();
            }
        };
        request.onerror = () => {
            failure = request.error;
            transaction.abort();
        };
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(failure || transaction.error || new Error('Could not save personality'));
        transaction.onerror = () => reject(failure || transaction.error || new Error('Could not save personality'));
    });
}

function save() {
    saveTimer = null;
    if(!storageReady || !database) return Promise.resolve();
    $('saved-status').textContent = 'Saving...';
    const pending = (async () => {
        try {
            await writeProfile(profile);
            $('storage-warning').hidden = true;
            $('saved-status').textContent = 'Saved in this browser';
        } catch(error) {
            storageReady = false;
            showStorageError('Could not save your personality. Download a .pbin before leaving this page.', error);
        }
    })();
    saveInFlight = pending;
    return pending;
}

function scheduleSave() {
    $('saved-status').textContent = storageReady ? 'Saving...' : 'Not saved in this browser';
    clearTimeout(saveTimer);
    if(storageReady) saveTimer = setTimeout(save, 400);
}

try {
    await openDatabase();
    const saved = await readWorkspace();
    if(saved !== null) {
        validateWorkspace(saved);
        profile = saved.personality || null;
    }
    storageReady = true;
    $('saved-status').textContent = saved ? 'Saved in this browser' : 'Saves in this browser';
} catch(error) {
    showStorageError('Browser storage is unavailable or the saved workspace is invalid. Changes to this personality will not be saved.', error);
}
updateWorkspaceActions();

initializePersonalityStudio({
    getProfile:() => profile,
    onChange:next => {
        if(!restoringProfile) {
            undo.push({ profile:profile ? structuredClone(profile) : null });
            if(undo.length > 100) undo.shift();
            redo.length = 0;
        }
        profile = structuredClone(next);
        scheduleSave();
    }
});
$('personality-panel').inert = false;

async function flushSave() {
    if(saveTimer) {
        clearTimeout(saveTimer);
        await save();
    } else if(saveInFlight) await saveInFlight;
    if(!storageReady || !database) throw new Error('Browser storage is unavailable');
}

function putWorkspace(workspace) {
    validateWorkspace(workspace);
    return new Promise((resolve, reject) => {
        const transaction = database.transaction('state', 'readwrite');
        transaction.objectStore('state').put(workspace, 'stack');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('Could not save workspace'));
    });
}

function restoreProfile(next) {
    profile = next ? structuredClone(next) : null;
    restoringProfile = true;
    try { document.dispatchEvent(new Event('booksmith-personality-restored')); }
    finally { restoringProfile = false; }
}

async function workspaceAction(action) {
    if(workspaceBusy || !storageReady) return;
    if($('personality-panel').getAttribute('aria-busy') === 'true') {
        $('storage-warning').textContent = 'Wait for the current personality task to finish.';
        $('storage-warning').hidden = false;
        return;
    }
    workspaceBusy = true;
    updateWorkspaceActions();
    $('personality-panel').inert = true;
    try { await action(); }
    catch(error) {
        console.error('BookSmith workspace action failed:', error);
        $('storage-warning').textContent = `Could not complete workspace action: ${error.message}`;
        $('storage-warning').hidden = false;
    } finally {
        $('personality-panel').inert = false;
        workspaceBusy = false;
        updateWorkspaceActions();
    }
}

async function currentWorkspace() {
    await flushSave();
    const saved = await readWorkspace();
    return saved === null ? emptyWorkspace() : validateWorkspace(saved);
}

function rememberWorkspace(workspace) {
    undo.push({ workspace:structuredClone(workspace) });
    if(undo.length > 100) undo.shift();
    redo.length = 0;
}

$('clear-all').addEventListener('click', () => workspaceAction(async () => {
    if(!confirm('Remove all opening books and personality? Reload other open BookSmith tabs afterward. You can undo this.')) return;
    const previous = await currentWorkspace();
    const cleared = emptyWorkspace();
    cleared.mode = previous.mode;
    cleared.orientation = previous.orientation;
    await putWorkspace(cleared);
    rememberWorkspace(previous);
    restoreProfile(null);
    $('storage-warning').hidden = true;
    $('saved-status').textContent = 'Saved in this browser';
}));

function applyHistory(from, to) {
    if(!from.length) return;
    if(from[from.length - 1].workspace) {
        workspaceAction(async () => {
            const current = await currentWorkspace();
            const entry = from[from.length - 1];
            await putWorkspace(entry.workspace);
            from.pop();
            to.push({ workspace:current });
            restoreProfile(entry.workspace.personality);
            $('storage-warning').hidden = true;
            $('saved-status').textContent = 'Saved in this browser';
        });
        return;
    }
    if(workspaceBusy) return;
    to.push({ profile:profile ? structuredClone(profile) : null });
    restoreProfile(from.pop().profile);
    scheduleSave();
}

document.addEventListener('keydown', event => {
    if(!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return;
    if(event.target.closest?.('textarea, [contenteditable="true"], input:not([type="range"], [type="radio"], [type="checkbox"], [type="file"])')) return;
    const key = event.key.toLowerCase();
    if(key === 'z') {
        event.preventDefault();
        applyHistory(event.shiftKey ? redo : undo, event.shiftKey ? undo : redo);
    } else if(key === 'y') {
        event.preventDefault();
        applyHistory(redo, undo);
    }
});

window.addEventListener('pagehide', () => {
    if(!saveTimer) return;
    clearTimeout(saveTimer);
    save();
});
