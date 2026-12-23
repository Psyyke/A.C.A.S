import { beggingFloaty, userStatElements } from './elementDeclarations.js';

const UNIQUE_POSITIONS_KEY = 'uniquePositions';
const UNIQUE_POSITIONS_FILTER_KEY = 'uniquePositionsFilter';
const BLOOM_BYTES = 32768; // 262,144 bits (~43.7 KB base64)
const BLOOM_BITS = BLOOM_BYTES * 8;
const BLOOM_MASK = BLOOM_BITS - 1;
const BLOOM_HASHES = 5;

let uniquePositionsFilter = null;

function showBeggingFloaty(minutes) {
    if(window.AcasInstances?.some(({ instance }) => !instance.instanceClosed)) return false;
    const hoursText = beggingFloaty?.querySelector('b');
    if(!hoursText) return false;

    hoursText.innerText = Math.round(minutes / 60);

    beggingFloaty.showModal();
    return true;
}

function showPendingUsageReminder() {
    const minutes = Number(localStorage.getItem(USER_USAGE_PREFIX + 'pendingUsageReminder'));
    if(minutes > 0 && showBeggingFloaty(minutes)) {
        localStorage.removeItem(USER_USAGE_PREFIX + 'pendingUsageReminder');
    }
}

function saveUserUsageStat(key, value) {
    localStorage.setItem(USER_USAGE_PREFIX + key, value);

    if(key === MINUTES_USED_STORAGE_KEY && (value % 1440 === 0)) {
        if(showBeggingFloaty(value)) {
            localStorage.removeItem(USER_USAGE_PREFIX + 'pendingUsageReminder');
        } else {
            localStorage.setItem(USER_USAGE_PREFIX + 'pendingUsageReminder', value);
        }
    }

    updateUserUsageStats(key, value);
}

export function incrementUserUsageStat(key, amount = 1) {
    const existing = getUserUsageStat(key);

    let newValue = amount;

    if(existing && !isNaN(existing.value)) {
        newValue = existing.value + amount;
    }

    saveUserUsageStat(key, newValue);
    return newValue;
}

function getUserUsageStat(key) {
    const val = localStorage.getItem(USER_USAGE_PREFIX + key);
    if(val === null) return null;

    return {
        key: key,
        value: Number(val)
    };
}

export function normalizeUniquePositionKey(fen) {
    if(typeof fen !== 'string') return null;
    const trimmed = fen.trim();
    if(!trimmed || !trimmed.includes('/')) return null;

    // Keep placement, turn, castling, and en passant; ignore move clocks so
    // transpositions and repeated positions across games never double-count.
    const parts = trimmed.split(/\s+/);
    return parts.slice(0, 4).join(' ');
}

function hashPositionPair(key) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    for(let i = 0; i < key.length; i++) {
        const c = key.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 = Math.imul(h2 ^ c, 0x85ebca6b);
        h2 = (h2 << 13) | (h2 >>> 19);
    }
    h1 ^= h1 >>> 16;
    h1 = Math.imul(h1, 0x85ebca6b);
    h1 ^= h1 >>> 13;
    h2 ^= h2 >>> 16;
    h2 = Math.imul(h2, 0xc2b2ae35);
    h2 ^= h2 >>> 16;
    // Ensure h2 is odd so step size is coprime with power-of-two BLOOM_BITS.
    return [h1 >>> 0, (h2 >>> 0) | 1];
}

function loadUniquePositionsFilter() {
    if(uniquePositionsFilter) return uniquePositionsFilter;

    const bytes = new Uint8Array(BLOOM_BYTES);
    try {
        const stored = localStorage.getItem(USER_USAGE_PREFIX + UNIQUE_POSITIONS_FILTER_KEY);
        if(stored) {
            const binary = atob(stored);
            const len = Math.min(binary.length, BLOOM_BYTES);
            for(let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
        }
    } catch(error) {
        // Ignore corrupt or unavailable filter storage and start clean.
    }
    uniquePositionsFilter = bytes;
    return bytes;
}

function saveUniquePositionsFilter(bytes) {
    try {
        const chunks = [];
        for(let i = 0; i < bytes.length; i += 0x8000) {
            chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
        }
        localStorage.setItem(USER_USAGE_PREFIX + UNIQUE_POSITIONS_FILTER_KEY, btoa(chunks.join('')));
    } catch(error) {
        // Storage quota or privacy mode must never interrupt live board updates.
    }
}

export function recordUniquePosition(fen) {
    const key = normalizeUniquePositionKey(fen);
    if(!key) return false;

    const bytes = loadUniquePositionsFilter();
    const [h1, h2] = hashPositionPair(key);

    let alreadySeen = true;
    for(let i = 0; i < BLOOM_HASHES; i++) {
        const bit = (h1 + Math.imul(i, h2)) & BLOOM_MASK;
        const byteIdx = bit >>> 3;
        const mask = 1 << (bit & 7);
        if((bytes[byteIdx] & mask) === 0) {
            alreadySeen = false;
            bytes[byteIdx] |= mask;
        }
    }

    if(alreadySeen) return false;

    saveUniquePositionsFilter(bytes);
    incrementUserUsageStat(UNIQUE_POSITIONS_KEY, 1);
    return true;
}

export function updateUserUsageStats(key = null, value = null) {
    if(key === null) showPendingUsageReminder();
    userStatElements.forEach(elem => {
        const elemKey = elem.dataset.key;

        if(key && elemKey !== key) return;

        const valueEl = elem.querySelector('p');
        if(!valueEl) return;

        const statValue = value !== null
            ? value
            : (getUserUsageStat(elemKey)?.value ?? 0);

        valueEl.textContent = FI_NUMBER_FORMATTER.format(statValue);
    });
}
