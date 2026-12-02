export const metricFlags = ['renderSquareAsDots', 'renderSquarePlayer', 'renderSquareEnemy',
    'renderSquareContested', 'renderSquareSafe', 'enableEveryPieceEvals', 'renderPiecePlayerCapture',
    'renderPieceEnemyCapture', 'renderPieceLongRange', 'renderPieceLongRangeStraight', 'renderKnightVision'];
export const pieceFlags = ['Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King', 'OtherPieces']
    .flatMap(piece => [`suggest${piece}`, `suggestEnemy${piece}`]);
export const turnFlags = ['alwaysMyTurn', 'onlyCalculateOwnTurn', 'reverseSide'];
const weightKeys = ['best', 'alternative', 'secondary', 'mistake', 'blunder', 'miss', 'other'];
const details = ['full', 'piece', 'destination', 'captures', 'movement', 'captures-destination',
    'movement-destination', 'captures-piece', 'movement-piece'];
const defaults = {
    searchMode: 'standard', depth: 10, nodes: 0, movetime: 1000, suggestions: 2, opacity: 50,
    onlyTopMoves: true, funnel: 'off', hintDetail: 'full', preferBook: false, habits: false, book: '', personality: '',
    ...Object.fromEntries([...metricFlags, ...turnFlags].map(key => [key, false])),
    ...Object.fromEntries(pieceFlags.map(key => [key, true])),
    renderOnExternalSite: false, renderVisionSide: 'both', moveAsFilledSquares: false,
    onlyShowWarningMoves: false, markMistakeMoves: true, markBlunderMoves: true, markMissMoves: true,
    autoConceal: 0, webhookEnabled: false, webhookUrl: '', webhookAvatar: '',
    webhookMessageTemplate: '{engine}: {bestMove}\n{fen}', webhookIncludeBoard: false, webhookIncludeRawUci: false,
    webhookInterval: 5000,
    weights: { best: 90, alternative: 10, secondary: 0, mistake: 0, blunder: 0, miss: 0, other: 0 },
    colors: { best: '#32CD32', secondary: '#1E90FF', mistake: '#FF8C00', blunder: '#FF0000', miss: '#9B30FF',
        opponent: '#DC143C', book: '#FFFFFF' }
};
const limits = { depth: [1, 500], nodes: [0, 99999999], movetime: [1, 100000], suggestions: [1, 10],
    opacity: [1, 100], autoConceal: [0, 3600000], webhookInterval: [1000, 3600000] };

export function normalizeEngineSettings(raw) {
    const settings = { ...defaults, weights: { ...defaults.weights }, colors: { ...defaults.colors } };
    for(const [key, choices] of Object.entries({ searchMode: ['standard', 'movetime', 'infinite'],
        funnel: ['off', 'books', 'all'], hintDetail: details, renderVisionSide: ['both', 'own', 'enemy'] }))
        if(choices.includes(raw?.[key])) settings[key] = raw[key];
    for(const [key, [min, max]] of Object.entries(limits))
        if(Number.isSafeInteger(raw?.[key]) && raw[key] >= min && raw[key] <= max) settings[key] = raw[key];
    for(const [key, value] of Object.entries(defaults))
        if(typeof value === 'boolean' && typeof raw?.[key] === 'boolean') settings[key] = raw[key];
    for(const key of ['book', 'personality', 'webhookUrl', 'webhookAvatar', 'webhookMessageTemplate'])
        if(typeof raw?.[key] === 'string' && raw[key].length <= 4096) settings[key] = raw[key];
    const weights = raw?.weights;
    if(weights && weightKeys.every(key => Number.isFinite(weights[key]) && weights[key] >= 0 && weights[key] <= 100)
        && Math.abs(weightKeys.reduce((sum, key) => sum + weights[key], 0) - 100) < 1e-6)
        settings.weights = Object.fromEntries(weightKeys.map(key => [key, weights[key]]));
    for(const key of Object.keys(settings.colors))
        if(/^#[0-9a-f]{6}$/i.test(raw?.colors?.[key] ?? '')) settings.colors[key] = raw.colors[key];
    return settings;
}

export function analysisPosition(state, settings) {
    const fields = state[5].split(' ');
    const playerColor = settings.reverseSide ? (state[2] === 'b' ? 'w' : 'b') : state[2];
    const allowed = !settings.onlyCalculateOwnTurn || fields[1] === playerColor;
    if(settings.alwaysMyTurn && fields[1] !== playerColor) {
        fields[1] = playerColor;
        // An en passant opportunity belongs to the observed side only.
        fields[3] = '-';
    }
    return { fen: fields.join(' '), playerColor, allowed };
}
