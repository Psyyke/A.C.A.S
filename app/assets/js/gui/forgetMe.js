import { activityLog } from '../misc/activityLog.js';

const button = document.getElementById('forget-me');

function deleteDatabase(name) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error(`Database ${name} is still open`));
    });
}

async function clearDatabases() {
    const canList = typeof indexedDB.databases === 'function';
    const names = canList ? (await indexedDB.databases()).map(database => database.name)
        : ['acas-browser-settings', 'A.C.A.S', 'A.C.A.S-backgrounds', 'A.C.A.S-lc0-weights',
            'MaiaModels', 'acas-maia3-personal-models', 'acas-pena', 'acas-dev-live',
            'A.C.A.S-BookSmith', 'acas-doppelmaia-prepared-games'];
    const results = await Promise.allSettled(names.map(deleteDatabase));
    const failures = results.filter(result => result.status === 'rejected');
    if(failures.length) throw new AggregateError(failures.map(result => result.reason), 'Could not clear all databases');
    if(!canList) throw new Error('This browser cannot list all databases');
}

async function clearFiles() {
    if(!navigator.storage?.getDirectory) return;
    const root = await navigator.storage.getDirectory();
    const names = [];
    for await(const [name] of root.entries()) names.push(name);
    for(const name of names) await root.removeEntry(name, { recursive: true });
}

async function clearCaches() {
    if(!window.caches) return;
    for(const name of await caches.keys()) await caches.delete(name);
}

async function clearWorkers() {
    if(!navigator.serviceWorker) return;
    for(const registration of await navigator.serviceWorker.getRegistrations()) {
        if(!await registration.unregister()) throw new Error('Could not unregister a service worker');
    }
}

async function clearBuckets() {
    if(!navigator.storageBuckets) return;
    for(const name of await navigator.storageBuckets.keys()) await navigator.storageBuckets.delete(name);
}

async function clearCookies() {
    let cookieStoreError;
    if(window.cookieStore) {
        try {
            for(const cookie of await cookieStore.getAll()) {
                const options = { name: cookie.name, domain: cookie.domain, path: cookie.path };
                if(cookie.partitioned) options.partitioned = true;
                await cookieStore.delete(options);
            }
        } catch(error) {
            cookieStoreError = error;
        }
    }

    const paths = ['/'];
    const segments = location.pathname.split('/').filter(Boolean);
    for(let i = 1; i <= segments.length; i++) {
        const path = '/' + segments.slice(0, i).join('/');
        paths.push(path, path + '/');
    }
    const hostParts = location.hostname.split('.');
    const domains = [''];
    for(let i = 0; i < hostParts.length - 1; i++) domains.push('; domain=' + hostParts.slice(i).join('.'));
    for(const cookie of document.cookie.split(';')) {
        const name = cookie.trim().split('=')[0];
        if(!name) continue;
        for(const path of paths) for(const domain of domains) {
            const expiry = `${name}=; max-age=0; path=${path}${domain}; SameSite=Lax`
                + (location.protocol === 'https:' ? '; Secure' : '');
            document.cookie = expiry;
            if(location.protocol === 'https:') document.cookie = expiry + '; Partitioned';
        }
    }
    if(cookieStoreError) throw cookieStoreError;
    if(document.cookie) throw new Error('Some accessible cookies could not be removed');
}

button.addEventListener('click', async () => {
    if(!confirm(`Forget this browser's data for ${location.origin}?\n\nThis also affects other apps on this origin.`)) return;
    if(!confirm('This removes browser settings, BookSmith books, data from other tools, cookies and offline data. Exported files and userscript manager settings stay intact.\n\nContinue?')) return;
    if(!confirm('This cannot be undone. Close other tabs for this site first. You will return to the home page after clearing.\n\nContinue?')) return;

    button.disabled = true;
    activityLog.stopPersistence();
    const results = await Promise.allSettled([
        clearDatabases(), clearFiles(), clearCaches(), clearWorkers(), clearBuckets(), clearCookies()
    ]);
    for(const name of ['localStorage', 'sessionStorage']) {
        try {
            window[name].clear();
        } catch(error) {
            results.push({ status: 'rejected', reason: error });
        }
    }
    const failures = results.filter(result => result.status === 'rejected');
    if(failures.length) {
        console.error('Could not clear all browser data', failures.map(result => result.reason));
        alert('Some browser data could not be cleared. Close other tabs and clear this site in your browser settings.');
    } else {
        alert('Accessible browser data was cleared. To remove protected cookies and browser cache too, clear this site in your browser settings.');
    }
    location.replace('../');
});
