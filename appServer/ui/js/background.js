// Custom background image, stored like the GUI's: the picture lives in IndexedDB, blur and dimness in localStorage.
const serverBackgroundReady = (() => {
    const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
    const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
    const KEY = 'custom-background';
    const dialog = document.getElementById('portSettingsDialog');
    const pick = document.getElementById('serverBackgroundPick');
    const clear = document.getElementById('serverBackgroundClear');
    const fileInput = document.getElementById('serverBackgroundFile');
    const sliders = { blur: document.getElementById('serverBackgroundBlur'), dim: document.getElementById('serverBackgroundDim') };
    const defaults = { blur: 10, dim: 70 };
    const rows = [...dialog.querySelectorAll('[data-background-setting]')];
    let imageUrl = null;
    let imageName = '';
    let database;

    function store(action, record) {
        database ??= new Promise((resolve, reject) => {
            const request = indexedDB.open('A.C.A.S-server-backgrounds', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('images');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return database.then(db => new Promise((resolve, reject) => {
            const transaction = db.transaction('images', action === 'get' ? 'readonly' : 'readwrite');
            const images = transaction.objectStore('images');
            const request = action === 'get' ? images.get(KEY) : action === 'put' ? images.put(record, KEY) : images.delete(KEY);
            transaction.oncomplete = () => resolve(request.result);
            transaction.onerror = transaction.onabort = () => reject(transaction.error || request.error);
        }));
    }

    const readable = url => new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => image.naturalWidth ? resolve() : reject(new Error(t('invalidImage')));
        image.onerror = () => reject(new Error(t('invalidImage')));
        image.src = url;
    });

    function show(url, name) {
        if(imageUrl) URL.revokeObjectURL(imageUrl);
        imageUrl = url;
        imageName = url ? name : '';
        document.documentElement.classList.toggle('has-background', Boolean(url));
        document.documentElement.style.setProperty('--background-image', url ? `url(${JSON.stringify(url)})` : 'none');
        refresh();
    }

    function refresh() {
        pick.textContent = imageName || t('noFile');
        pick.title = imageName;
        clear.hidden = !imageUrl;
        rows.forEach(row => {
            row.classList.toggle('unavailable', !imageUrl);
            row.querySelector('input').disabled = !imageUrl;
        });
        Object.entries(sliders).forEach(([name, slider]) => {
            const value = slider.valueAsNumber;
            slider.style.setProperty('--fill', `${value / slider.max * 100}%`);
            document.documentElement.style.setProperty(`--background-${name}`, name === 'blur' ? `${value}px` : String(value));
        });
    }

    Object.entries(sliders).forEach(([name, slider]) => {
        const saved = Number(localStorage.getItem(`acas-server-background-${name}`) ?? defaults[name]);
        slider.value = String(Number.isFinite(saved) ? saved : defaults[name]);
        slider.addEventListener('input', refresh);
        slider.addEventListener('change', () => {
            try { localStorage.setItem(`acas-server-background-${name}`, slider.value); } catch {}
        });
    });

    pick.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if(!file) return;
        let url = null;
        try {
            if(!IMAGE_TYPES.has(file.type)) throw new Error(t('imageType'));
            if(file.size > MAX_IMAGE_SIZE) throw new Error(t('imageSize'));
            url = URL.createObjectURL(file);
            await readable(url);
            await store('put', { file, name: file.name });
            show(url, file.name);
            url = null;
        } catch(error) {
            console.error('Custom background:', error);
            const known = ['imageType', 'imageSize', 'invalidImage'].map(key => t(key));
            toast.error(known.includes(error.message) ? error.message : t('imageSaveFailed'), 6000);
        } finally {
            if(url) URL.revokeObjectURL(url);
        }
    });
    clear.addEventListener('click', async () => {
        try { await store('delete'); } catch(error) { console.error('Custom background:', error); }
        show(null);
    });

    // Pressing a faded slider points at the image picker.
    dialog.addEventListener('pointerdown', event => {
        if(!rows.includes(event.target.closest?.('.unavailable'))) return;
        event.preventDefault();
        const target = pick.closest('.server-settings-row');
        target.classList.remove('blocker');
        void target.offsetWidth;
        target.classList.add('blocker');
    });
    dialog.addEventListener('animationend', event => event.target.classList.remove('blocker'));
    document.addEventListener('server-language-changed', refresh);

    refresh();
    return store('get').then(async record => {
        if(!(record?.file instanceof Blob) || !IMAGE_TYPES.has(record.file.type)) return;
        const url = URL.createObjectURL(record.file);
        try {
            await readable(url);
            show(url, record.name || t('backgroundImage'));
        } catch(error) {
            URL.revokeObjectURL(url);
            throw error;
        }
    }).catch(error => console.error('Custom background:', error));
})();
