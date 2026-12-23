import { featureText } from '../misc/featureTranslations.js';

export const LOCAL_PLAY_DOMAIN = 'Play vs A.C.A.S';

export const localPlayStrings = {
    button: 'Play',
    name: 'Play vs A.C.A.S',
    title: 'Play a local chess game against your A.C.A.S config',
    undo: 'Undo',
    undoTitle: 'Take back last move',
    flip: 'Flip',
    flipTitle: 'Switch sides',
    newGame: 'New',
    newGameTitle: 'Start a new game',
    close: 'Close',
    closeTitle: 'Close game',
    startFailed: 'Could not start local game.',
    checkmateWin: 'Checkmate! You win.',
    checkmateLoss: 'Checkmate! A.C.A.S wins.',
    stalemate: 'Draw (Stalemate)',
    repetition: 'Draw (Repetition)',
    insufficientMaterial: 'Draw (Insufficient material)',
    draw: 'Draw'
};

export function localPlayText(key, values) {
    return featureText('localPlay', key, localPlayStrings[key], values);
}
