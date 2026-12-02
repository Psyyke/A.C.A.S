import { readFile } from 'fs/promises';
import { createHash } from 'crypto';
import { mainWindow } from './main.js';

export async function createEngineID(filePath) {
    if(!filePath) throw new Error('Missing engine file path!');

    const buffer = await readFile(filePath);
    const hash = createHash('sha256').update(buffer).digest('hex');

    return hash;
}

export function verifyLaunchParams(params) {
    if(params === null || params === undefined) return [];

    if(typeof params === "string") {
        const trimmed = params.trim();

        if(trimmed === '' || trimmed.toLowerCase() === 'nan') {
            return [];
        }

        if(/[\r\n]/.test(params)) throw new Error('Invalid line break in launch parameters.');
        // Quotes only group a single argument. Backslashes are path separators, not shell escapes.
        const args = [];
        let current = '', quote = '';
        for(const ch of trimmed) {
            if(quote) {
                if(ch === quote) quote = '';
                else current += ch;
            } else if(ch === '"' || ch === "'") quote = ch;
            else if(ch === ' ' || ch === '\t') {
                if(current) args.push(current);
                current = '';
            } else current += ch;
        }
        if(quote) throw new Error('Unclosed quote in launch parameters.');
        if(current) args.push(current);
        params = args;
    }

    if(!Array.isArray(params)) throw new Error('"launchParams" must be a string or array.');

    const args = [];

    for(const arg of params) {
        if(typeof arg !== "string") throw new Error('Invalid launch parameter type.');

        const trimmed = arg.trim();

        if(trimmed === "" || trimmed.toLowerCase() === "nan") {
            continue;
        }

        if(!/^[\p{L}\p{M}\p{N} ._\-=\\/+:]+$/u.test(arg)) throw new Error('Invalid character in launch parameter.');

        args.push(trimmed);
    }

    return args;
}

export function toast(type, text, ms) {
    if(!mainWindow || mainWindow.isDestroyed()) return;

    mainWindow.webContents.send('toast', { type, text, ms });
}