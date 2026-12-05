import { featureText } from '../misc/featureTranslations.js';

export const screenBoardStrings = {
    name: 'Screenshare',
    title: 'Share a screen, window or tab and A.C.A.S reads the chess board from it',
    active: 'Screenshare active',
    serverSearching: 'Local server is looking for a board...',
    serverReading: 'Local server is reading the board.',
    serverUpdate: 'Update the local server to read the screen.',
    serverFailed: 'Local screen reader: {error}',
    stop: 'Stop',
    captureFailed: 'Screenshare failed to start.',
    waitingEngine: 'Waiting for the engine before showing the shared board.',
    instanceFailed: 'A.C.A.S could not open an instance for the shared screen.',
    ended: 'Screenshare ended.',
    crashed: 'The screen reader stopped unexpectedly.',
    stopped: 'Stopped reading the shared screen.',
    setupFailed: 'The screen reader could not start.',
    started: 'A.C.A.S reads your shared screen to find the chessboard. Everything is processed locally on your device, so your screen content stays private.',
    overlayUpdate: 'Update the local server to position Screenshare drawings.',
    overlayLimit: 'Capture matching limit reached.',
    overlayNoMatch: 'Screenshare board is hidden or has no unique screen match.',
    overlayFailed: 'Cannot match Screenshare board: {error}',
    screenPermission: 'Allow Screen Recording for the Calculation Server in macOS settings.',
    noDisplays: 'No display images available. Check screen recording permissions.'
};

export function screenBoardText(key, values) {
    return featureText('screenBoard', key, screenBoardStrings[key], values);
}

