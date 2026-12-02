import CaptureExchange, { getPieceValue } from '../misc/captureExchange.js';
import { variantConfig } from '../misc/variantPosition.js';

export const tacticalFlags = ['renderPins', 'renderForks', 'renderOverloaded', 'renderPassedPawns', 'renderKingEscapes'];
const directions = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const colorOf = piece => piece === piece.toUpperCase() ? 'w' : 'b';
const squareOf = index => `${String.fromCharCode(97 + index % 8)}${8 - Math.floor(index / 8)}`;
const cache = new Map();

export function findTactics(fen, settings) {
    const key = JSON.stringify([fen, ...tacticalFlags.map(flag => settings[flag] === true)]);
    if(cache.has(key)) return cache.get(key);
    const exchange = new CaptureExchange(fen);
    if(!exchange.valid) throw new Error('Tactical vision requires a valid orthodox board with both kings.');
    const board = exchange.board;
    const pieces = board.flatMap((piece, index) => piece ? [{ index, piece, color: colorOf(piece) }] : []);
    const result = { pins: [], forks: [], overloaded: [], passed: [], escapes: [] };
    const legal = (from, to, color) => {
        const piece = board[from], target = board[to], king = exchange.kings[color];
        board[from] = null;
        board[to] = piece;
        if(piece.toLowerCase() === 'k') exchange.kings[color] = to;
        try { return exchange.attackersTo(exchange.kings[color], color === 'w' ? 'b' : 'w').length === 0; }
        finally { board[from] = piece; board[to] = target; exchange.kings[color] = king; }
    };
    const attackers = (target, color) => exchange.attackersTo(target, color).filter(from => legal(from, target, color));
    for(const { index: from, piece, color } of pieces) {
        const type = piece.toLowerCase(), opponent = color === 'w' ? 'b' : 'w';
        const row = Math.floor(from / 8), col = from % 8;
        if(settings.renderPins && 'brq'.includes(type)) {
            for(const [dy, dx] of directions) {
                if(type === 'b' && (!dy || !dx) || type === 'r' && dy && dx) continue;
                let blocker = null;
                for(let y = row + dy, x = col + dx; y >= 0 && y < 8 && x >= 0 && x < 8; y += dy, x += dx) {
                    const target = y * 8 + x, victim = board[target];
                    if(!victim) continue;
                    if(blocker === null) { blocker = target; continue; }
                    const xray = colorOf(board[blocker]) === color;
                    if(colorOf(victim) !== color && (xray ? getPieceValue(victim) >= 3
                        : getPieceValue(victim) > getPieceValue(board[blocker]) && legal(from, blocker, color))) {
                        result.pins.push({ from, blocker, target, color, xray });
                    }
                    break;
                }
            }
        }
        if(settings.renderForks && type !== 'k') {
            const targets = pieces.filter(target => target.color === opponent && getPieceValue(target.piece) >= 3
                && exchange.attackersTo(target.index, color).includes(from) && legal(from, target.index, color))
                .map(target => target.index);
            if(targets.length >= 2) result.forks.push({ from, targets, color });
        }
        if(settings.renderOverloaded && type !== 'k' && type !== 'p') {
            const targets = [];
            for(const target of pieces) {
                if(target.index === from || target.color !== color || target.piece.toLowerCase() === 'k'
                    || getPieceValue(target.piece) < 3 || !attackers(target.index, opponent).length
                    || !attackers(target.index, color).includes(from) || exchange.captureLoss(squareOf(target.index)) > 0) continue;
                board[from] = null;
                try {
                    if(exchange.captureLoss(squareOf(target.index)) > 0) targets.push(target.index);
                } finally { board[from] = piece; }
            }
            if(targets.length >= 2) result.overloaded.push({ from, targets, color });
        }
        if(settings.renderPassedPawns && type === 'p') {
            const step = color === 'w' ? -1 : 1;
            const opposingPawnAhead = pieces.some(target => target.color === opponent && target.piece.toLowerCase() === 'p'
                && Math.abs(target.index % 8 - col) <= 1 && (Math.floor(target.index / 8) - row) * step > 0);
            if(!opposingPawnAhead && row > 0 && row < 7) {
                const path = [];
                for(let y = row + step; y >= 0 && y < 8 && !board[y * 8 + col]; y += step) path.push(y * 8 + col);
                if(path.length) result.passed.push({ from, path, color,
                    promotes: Math.floor(path.at(-1) / 8) === (color === 'w' ? 0 : 7) });
            }
        }
        if(settings.renderKingEscapes && type === 'k') {
            const targets = [];
            for(const [dy, dx] of directions) {
                const y = row + dy, x = col + dx;
                if(y < 0 || y > 7 || x < 0 || x > 7) continue;
                const target = y * 8 + x, victim = board[target];
                if(victim && (colorOf(victim) === color || victim.toLowerCase() === 'k')) continue;
                if(legal(from, target, color)) targets.push(target);
            }
            if(targets.length) result.escapes.push({ from, targets, color });
        }
    }
    cache.set(key, result);
    if(cache.size > 32) cache.delete(cache.keys().next().value);
    return result;
}

export function createTacticalShapes(input) {
    const { fen, settings = {}, playerColor = 'w' } = input;
    if(!tacticalFlags.some(flag => settings[flag]) || variantConfig(input).variant !== 'chess') return [];
    const tactics = findTactics(fen, settings), shapes = [];
    const visible = color => settings.renderVisionSide !== (color === playerColor ? 'enemy' : 'own');
    const ink = color => color === playerColor ? '#8fc6b2' : '#d78e86';
    const add = (type, positions, pixelArt, color, label, extra = {}) => {
        const badge = ['clasp', 'forkMark', 'chain'].includes(pixelArt);
        shapes.push({
            shapeType: type, shapeSquare: positions, pixelArt,
            shapeConfig: { style: `fill: ${ink(color)}; opacity: ${badge ? 0.95 : 0.65}; pointer-events: none;`,
                ...(type === 'text' ? { text: label, size: badge ? 1.8 : 1.5,
                    position: badge ? [0.6, -0.6] : [0, 0] } : {}) },
            title: label, ariaLabel: label, ...extra
        });
    };
    const icon = (square, art, color, label, extra) => add('text', squareOf(square), art, color, label, extra);
    const line = (from, to, art, color, label, extra) => add('arrow', [squareOf(from), squareOf(to)], art, color, label, extra);
    for(const pin of tactics.pins.filter(item => visible(item.color))) {
        const label = `${pin.xray ? 'X-ray' : 'Pin'}: ${squareOf(pin.from)} through ${squareOf(pin.blocker)} to ${squareOf(pin.target)}`;
        line(pin.from, pin.blocker, 'thread', pin.color, label);
        line(pin.blocker, pin.target, 'thread', pin.color, label);
        icon(pin.blocker, 'clasp', pin.color, label);
    }
    for(const fork of tactics.forks.filter(item => visible(item.color))) {
        const label = `Double attack from ${squareOf(fork.from)}: ${fork.targets.map(squareOf).join(', ')}`;
        icon(fork.from, 'forkMark', fork.color, label);
        for(const target of fork.targets) line(fork.from, target, 'fork', fork.color, label);
    }
    for(const defender of tactics.overloaded.filter(item => visible(item.color))) {
        const label = `Defensive dependency on ${squareOf(defender.from)}: ${defender.targets.map(squareOf).join(', ')}`;
        icon(defender.from, 'chain', defender.color, label);
        for(const target of defender.targets)
            line(defender.from, target, 'defender', defender.color, label, { hoverSquare: squareOf(defender.from) });
    }
    for(const pawn of tactics.passed.filter(item => visible(item.color))) {
        const label = `Passed pawn on ${squareOf(pawn.from)}`;
        for(const target of pawn.path)
            icon(target, pawn.promotes && target === pawn.path.at(-1) ? 'crown' : 'step', pawn.color, label);
    }
    for(const king of tactics.escapes.filter(item => visible(item.color)))
        for(const target of king.targets) icon(target, 'gate', king.color, `Safe king step from ${squareOf(king.from)} to ${squareOf(target)}`);
    return shapes;
}
