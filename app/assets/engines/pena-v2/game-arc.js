import { Chess, SQUARES } from '../libraries/chessjs/chess.js';
import { pinAwareSee } from './binprop-chess.js';
import { cpToWinProb } from './board-analysis.js';
import { lookupOpeningAtlas } from './knowledge-loader.js';

// Temporal Whole-Game Narrative Engine for Pena.
// Tracks game phases and transitions, multi-move behavior trajectories,
// root-cause back-chaining (up to 12 plies back), turning points, momentum,
// and concise 1-2 habit post-game debriefs.

const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });
const PHASE_RANK = Object.freeze({ opening: 0, middlegame: 1, endgame: 2 });
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);

function otherColor(color) {
    return color === 'w' ? 'b' : 'w';
}

function fileIndex(sq) {
    return sq.charCodeAt(0) - 97;
}

function rankNum(sq) {
    return Number(sq[1]);
}

function chebyshev(a, b) {
    return Math.max(Math.abs(fileIndex(a) - fileIndex(b)), Math.abs(rankNum(a) - rankNum(b)));
}

function isDarkSquare(sq) {
    return (fileIndex(sq) + (rankNum(sq) - 1)) % 2 === 0;
}

function enemyNearKingZone(boardInfo, defenderColor) {
    if(!boardInfo) return false;
    const kingSq = defenderColor === 'w' ? boardInfo.whiteKing : boardInfo.blackKing;
    if(!kingSq) return false;
    const attackerColor = otherColor(defenderColor);
    return boardInfo.byColor[attackerColor].some(p =>
        (p.type === 'q' || p.type === 'b' || p.type === 'n' || p.type === 'r')
        && chebyshev(p.square, kingSq) <= 2
    );
}

function enemyTargetsWeakKingOrC7F7(boardInfo, defenderColor) {
    if(!boardInfo) return null;
    const attackerColor = otherColor(defenderColor);
    const cTarget = defenderColor === 'b' ? 'c7' : 'c2';
    const fTarget = defenderColor === 'b' ? 'f7' : 'f2';
    const turnFen = boardInfo.board.fen().replace(/ [wb] /, ` ${attackerColor} `);
    const atkBoard = safeChess(turnFen);
    if(!atkBoard) return null;
    const moves = atkBoard.moves({ verbose: true });
    // 1. Direct attack on c7/c2 (e.g. Nd5 eyeing c7 fork!)
    const cHit = moves.find(m => m.to === cTarget && m.piece !== 'p');
    if(cHit) return { target: cTarget, attacker: cHit.piece, from: cHit.from };
    // 2. 1-hop knight outpost threat toward c7/c2 (e.g. Nc3 -> Nd5 eyeing c7 right before Nd5 lands!)
    const jumpOutposts = defenderColor === 'b' ? [{ sq: 'd5', target: 'c7' }, { sq: 'b5', target: 'c7' }, { sq: 'g5', target: 'f7' }]
        : [{ sq: 'd4', target: 'c2' }, { sq: 'b4', target: 'c2' }, { sq: 'g4', target: 'f2' }];
    for(const jp of jumpOutposts) {
        const hop = moves.find(m => m.piece === 'n' && m.to === jp.sq);
        if(hop) return { target: jp.target, attacker: 'n', from: hop.from };
    }
    // 3. Direct attack on f7/f2
    const fHit = moves.find(m => m.to === fTarget && m.piece !== 'p');
    if(fHit) return { target: fTarget, attacker: fHit.piece, from: fHit.from };
    return null;
}

function hasExposedKingDiagonal(boardInfo, defenderColor) {
    if(!boardInfo) return false;
    const kingSq = defenderColor === 'w' ? boardInfo.whiteKing : boardInfo.blackKing;
    const startKing = defenderColor === 'w' ? 'e1' : 'e8';
    if(kingSq !== startKing) return false;
    const diagSqs = defenderColor === 'w' ? ['f2', 'g3'] : ['f7', 'g6'];
    if(!diagSqs.every(s => !boardInfo.board.get(s))) return false;
    const attackerColor = otherColor(defenderColor);
    const diagDark = isDarkSquare(diagSqs[0]);
    const hasDiagAttacker = boardInfo.byColor[attackerColor].some(p =>
        p.type === 'q' || (p.type === 'b' && isDarkSquare(p.square) === diagDark)
    );
    return hasDiagAttacker;
}

function pendingColorComplexInvader(boardInfo, defenderColor, dark) {
    if(!boardInfo) return null;
    const kingSq = defenderColor === 'w' ? boardInfo.whiteKing : boardInfo.blackKing;
    if(!kingSq) return null;
    const attackerColor = otherColor(defenderColor);
    const turnFen = boardInfo.board.fen().replace(/ [wb] /, ` ${attackerColor} `);
    const atkBoard = safeChess(turnFen);
    if(!atkBoard) return null;
    const moves = atkBoard.moves({ verbose: true });
    const hit = moves.find(m =>
        (m.piece === 'q' || m.piece === 'b')
        && isDarkSquare(m.to) === dark
        && chebyshev(m.to, kingSq) <= 2
    );
    return hit ? { type: hit.piece, square: hit.to } : null;
}

function hasColorBishop(boardInfo, color, dark) {
    if(!boardInfo) return false;
    return boardInfo.byColor[color].some(p => p.type === 'b' && isDarkSquare(p.square) === dark);
}

function safeChess(fen) {
    if(!fen || typeof fen !== 'string') return null;
    try {
        const board = new Chess();
        return board.load(fen) ? board : null;
    } catch {
        return null;
    }
}

function inspectBoard(fen) {
    const board = safeChess(fen);
    if(!board) return null;
    const pieces = [];
    for(const sq of SQUARES) {
        const piece = board.get(sq);
        if(piece) pieces.push({ square: sq, type: piece.type, color: piece.color });
    }
    const byColor = { w: [], b: [] };
    for(const p of pieces) byColor[p.color].push(p);

    const nonPawnMat = color => byColor[color].reduce((sum, p) => sum + (p.type === 'p' ? 0 : PIECE_VALUES[p.type]), 0);
    const homeRank = color => color === 'w' ? '1' : '8';
    const homeMinors = color => byColor[color].filter(p => (p.type === 'n' || p.type === 'b') && p.square[1] === homeRank(color)).length;
    const kingOf = color => byColor[color].find(p => p.type === 'k')?.square || null;
    const isCastled = color => {
        const kingSq = kingOf(color);
        if(!kingSq) return false;
        const home = homeRank(color);
        return kingSq[1] === home && (kingSq[0] === 'g' || kingSq[0] === 'h' || kingSq[0] === 'c' || kingSq[0] === 'b');
    };
    const queens = pieces.filter(p => p.type === 'q').length;
    const nonPawnPieces = pieces.filter(p => p.type !== 'p' && p.type !== 'k').length;
    const fields = fen.split(' ');
    const fullmove = Number(fields[5]) || 1;
    const turn = fields[1] === 'b' ? 'b' : 'w';
    const inCheck = board.in_check();

    return {
        board,
        pieces,
        byColor,
        queens,
        nonPawnPieces,
        whiteMat: nonPawnMat('w'),
        blackMat: nonPawnMat('b'),
        totalNonPawnMat: nonPawnMat('w') + nonPawnMat('b'),
        whiteHomeMinors: homeMinors('w'),
        blackHomeMinors: homeMinors('b'),
        whiteKing: kingOf('w'),
        blackKing: kingOf('b'),
        whiteCastled: isCastled('w'),
        blackCastled: isCastled('b'),
        fullmove,
        turn,
        inCheck
    };
}

function resolvePlayedMove(beforeFen, afterFen, uci, san) {
    const before = safeChess(beforeFen);
    if(!before) return null;
    const legal = before.moves({ verbose: true });
    if(uci && typeof uci === 'string') {
        const cleanUci = uci.trim().toLowerCase();
        const found = legal.find(m => (m.from + m.to + (m.promotion || '')) === cleanUci);
        if(found) return found;
    }
    if(san && typeof san === 'string') {
        const cleanSan = san.trim().replace(/[!?]+$/g, '');
        const found = legal.find(m => m.san === cleanSan || m.san.replace(/[+#]$/, '') === cleanSan.replace(/[+#]$/, ''));
        if(found) return found;
    }
    if(afterFen && typeof afterFen === 'string') {
        const targetPrefix = afterFen.split(' ').slice(0, 4).join(' ');
        for(const m of legal) {
            const probe = safeChess(beforeFen);
            probe.move(m);
            if(probe.fen().split(' ').slice(0, 4).join(' ') === targetPrefix) return m;
        }
    }
    return null;
}

export function detectGamePhase(fen, { ply = 0, previousPhase = null } = {}) {
    const info = inspectBoard(fen);
    if(!info) return previousPhase || 'opening';

    let phase = 'opening';
    const isEndgame = (info.queens === 0 && info.nonPawnPieces <= 6)
        || info.totalNonPawnMat <= 20
        || (info.whiteMat <= 10 && info.blackMat <= 10);

    if(isEndgame) {
        phase = 'endgame';
    } else {
        const effectivePly = ply || (info.fullmove - 1) * 2 + (info.turn === 'b' ? 1 : 0);
        const bothDeveloped = info.whiteHomeMinors <= 1 && info.blackHomeMinors <= 1 && info.fullmove >= 6;
        const bothCastledAndActive = info.whiteCastled && info.blackCastled
            && info.whiteHomeMinors <= 2 && info.blackHomeMinors <= 2 && info.fullmove >= 5;
        if(info.queens < 2 || effectivePly >= 20 || info.fullmove >= 11 || bothDeveloped || bothCastledAndActive) {
            phase = 'middlegame';
        }
    }

    if(previousPhase && PHASE_RANK[previousPhase] > PHASE_RANK[phase]) {
        return previousPhase;
    }
    return phase;
}

function centerDistance(sq) {
    const f = fileIndex(sq);
    const r = rankNum(sq) - 1;
    return Math.min(Math.abs(f - 3), Math.abs(f - 4)) + Math.min(Math.abs(r - 3), Math.abs(r - 4));
}

function isKingShieldFile(file, kingSq) {
    if(!kingSq) return false;
    const kf = kingSq[0];
    if(kf === 'g' || kf === 'h') return file === 'f' || file === 'g' || file === 'h';
    if(kf === 'b' || kf === 'c' || kf === 'a') return file === 'a' || file === 'b' || file === 'c';
    // Uncastled king on e-file: f-pawn and g-pawn open the lethal e1-h4 / e8-h5 diagonal.
    if(kf === 'e') return file === 'f' || file === 'g';
    return false;
}

function sliderAttacksKingZone(boardInfo, defenderColor) {
    if(!boardInfo) return false;
    const kingSq = defenderColor === 'w' ? boardInfo.whiteKing : boardInfo.blackKing;
    if(!kingSq) return false;
    const attackerColor = otherColor(defenderColor);
    const kf = fileIndex(kingSq), kr = rankNum(kingSq);
    const dirs = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
    for(const [dx, dy] of dirs) {
        const isDiag = dx !== 0 && dy !== 0;
        for(let step = 1; step < 8; step++) {
            const f = kf + dx * step, r = kr + dy * step;
            if(f < 0 || f > 7 || r < 1 || r > 8) break;
            const sq = 'abcdefgh'[f] + r;
            const piece = boardInfo.board.get(sq);
            if(!piece) continue;
            if(piece.color === attackerColor && (piece.type === 'q' || (isDiag ? piece.type === 'b' : piece.type === 'r'))) {
                return { attacker: piece, square: sq, line: isDiag ? 'diagonal' : 'file/rank' };
            }
            break;
        }
    }
    return false;
}

function openCenterFiles(boardInfo) {
    if(!boardInfo) return false;
    const pawnsOn = file => boardInfo.pieces.filter(p => p.type === 'p' && p.square[0] === file).length;
    return pawnsOn('e') <= 1 || pawnsOn('d') <= 1;
}

function hasHomeMinorLag(boardInfo, color) {
    if(!boardInfo) return false;
    return (color === 'w' ? boardInfo.whiteHomeMinors : boardInfo.blackHomeMinors) >= 2;
}

function formatMoveLabel(entry) {
    if(entry.move?.san) return `${entry.moveNumber}. ${entry.move.san}`;
    if(entry.san) return `${entry.moveNumber}. ${entry.san}`;
    return `move ${Math.ceil(entry.ply / 2)}`;
}

function humanMoveNum(ply) {
    return Math.max(1, Math.ceil((Number(ply) || 1) / 2));
}

function isCentralPawnBreakEntry(entry) {
    if(!entry || !entry.move || entry.move.piece !== 'p') return false;
    const fromFile = entry.move.from[0];
    if(!'cdef'.includes(fromFile)) return false;
    // Capturing an enemy central pawn is a central pawn break/tension release
    if(entry.move.captured === 'p' && 'cdef'.includes(entry.move.to[0])) return true;
    // Pushing a c/d/e/f pawn to challenge an enemy central pawn on c/d/e/f files
    const board = entry.boardInfo?.board;
    if(!board) return false;
    const col = entry.move.color;
    const opp = otherColor(col);
    const dir = col === 'w' ? 1 : -1;
    const tf = fileIndex(entry.move.to);
    const tr = rankNum(entry.move.to) + dir;
    if(tr < 1 || tr > 8) return false;
    for(const df of [-1, 1]) {
        const ef = tf + df;
        if(ef < 2 || ef > 5) continue; // c/d/e/f files only
        const occ = board.get('abcdefgh'[ef] + tr);
        if(occ && occ.color === opp && occ.type === 'p') return true;
    }
    return false;
}

function findKickedEnemyPiece(entry) {
    if(!entry || !entry.move || entry.move.piece !== 'p' || entry.move.captured) return null;
    const board = entry.boardInfo?.board;
    if(!board) return null;
    const col = entry.move.color;
    const opp = otherColor(col);
    const dir = col === 'w' ? 1 : -1;
    const tf = fileIndex(entry.move.to);
    const tr = rankNum(entry.move.to) + dir;
    if(tr < 1 || tr > 8) return null;
    let best = null;
    for(const df of [-1, 1]) {
        const ef = tf + df;
        if(ef < 0 || ef > 7) continue;
        const targetSq = 'abcdefgh'[ef] + tr;
        const occ = board.get(targetSq);
        if(occ && occ.color === opp && (occ.type === 'n' || occ.type === 'b' || occ.type === 'r' || occ.type === 'q')) {
            if(!best || PIECE_VALUES[occ.type] > PIECE_VALUES[best.type]) {
                best = { type: occ.type, name: PIECE_NAMES[occ.type] || 'piece', square: targetSq };
            }
        }
    }
    return best;
}

function isTempoKickingPawnMove(entry) {
    return Boolean(findKickedEnemyPiece(entry));
}

function inspectCentralOutpost(entry, side) {
    if(!entry || !entry.move || entry.move.captured) return null;
    const piece = entry.move.piece;
    if(piece !== 'n' && piece !== 'b') return null;
    const destSq = entry.move.to;
    if(!destSq) return null;
    const board = entry.boardInfo?.board;
    if(!board) return null;
    const f = fileIndex(destSq);
    const r = rankNum(destSq);
    const isExtendedCenter = f >= 2 && f <= 5 && (side === 'w' ? (r >= 4 && r <= 6) : (r >= 3 && r <= 5));
    if(!isExtendedCenter) return null;

    const dir = side === 'w' ? 1 : -1;
    const opp = otherColor(side);
    // Check friendly pawn support diagonally behind destSq
    let pawnSupported = false;
    const supportRank = r - dir;
    if(supportRank >= 1 && supportRank <= 8) {
        for(const df of [-1, 1]) {
            const sf = f + df;
            if(sf < 0 || sf > 7) continue;
            const occ = board.get('abcdefgh'[sf] + supportRank);
            if(occ && occ.color === side && occ.type === 'p') {
                pawnSupported = true;
                break;
            }
        }
    }
    // Check whether any enemy pawn on adjacent files can still advance to attack destSq
    let enemyPawnCanKick = false;
    for(const df of [-1, 1]) {
        const ef = f + df;
        if(ef < 0 || ef > 7) continue;
        const efChar = 'abcdefgh'[ef];
        const hasEnemyKicker = entry.boardInfo.byColor[opp].some(p => {
            if(p.type !== 'p' || p.square[0] !== efChar) return false;
            const pr = rankNum(p.square);
            return opp === 'b' ? pr > r : pr < r;
        });
        if(hasEnemyKicker) {
            enemyPawnCanKick = true;
            break;
        }
    }

    return {
        piece,
        pieceName: PIECE_NAMES[piece] || 'piece',
        destSq,
        pawnSupported,
        isCenterSquare: CENTER_SQUARES.has(destSq),
        isTrueOutpost: pawnSupported && !enemyPawnCanKick
    };
}

function formatBlunderLossPhrase(loss) {
    if(!loss) return '';
    const pName = PIECE_NAMES[loss.type] || 'piece';
    if(loss.type === 'p') return `a pawn on ${loss.square} to ${loss.captureSan}`;
    if(loss.type === 'r' && loss.label === 'the exchange') return `the exchange on ${loss.square} to ${loss.captureSan}`;
    if(loss.type === 'q' || loss.type === 'r' || loss.type === 'b' || loss.type === 'n') {
        return `your ${pName} on ${loss.square} to ${loss.captureSan}`;
    }
    return `${loss.label || 'heavy material'} on ${loss.square} to ${loss.captureSan}`;
}

/**
 * Deterministic check: does `fen` allow the opponent (side to move) an immediate uncapturable royal fork
 * (check + simultaneous attack on a rook or queen of `defenderColor`, e.g. ...Nxc2+ forking Ke1 + Ra1)?
 */
function allowsImmediateRoyalFork(fen, defenderColor) {
    const board = safeChess(fen);
    if(!board) return null;
    const oppColor = otherColor(defenderColor);
    if(board.turn() !== oppColor) return null;

    const legal = board.moves({ verbose: true });
    for(const m of legal) {
        if(!/[+#]$/.test(m.san || '')) continue;
        const after = safeChess(fen);
        if(!after || !after.move(m)) continue;
        // Must not be immediately capturable by the defender
        const defenderReplies = after.moves({ verbose: true });
        if(defenderReplies.some(r => r.to === m.to && r.captured)) continue;

        // Inspect attacked defender pieces from m.to (flip turn to oppColor on a clone or check attack geometry)
        const flippedFen = after.fen().replace(/ [wb] /, ` ${oppColor} `);
        const atkBoard = safeChess(flippedFen);
        if(!atkBoard) continue;
        const forkTarget = atkBoard.moves({ verbose: true }).find(am => {
            if(am.from !== m.to || !am.captured) return false;
            const victim = after.get(am.to);
            if(!victim || victim.color !== defenderColor) return false;
            return (victim.type === 'q' || victim.type === 'r') && PIECE_VALUES[victim.type] > PIECE_VALUES[m.piece];
        });
        if(forkTarget) {
            const victim = after.get(forkTarget.to);
            return {
                san: m.san,
                targetType: victim.type === 'q' ? 'queen' : 'rook',
                targetSq: forkTarget.to
            };
        }
    }
    return null;
}

const PIECE_NAMES = Object.freeze({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' });

/**
 * Deterministic blunder-material evaluator: checks actual immediate material loss on `entry.fen`
 * (plus eval drop scale) so piece-losing blunders (e.g. Nd2?? -> Bxd2, deltaCp <= -250)
 * are NEVER mislabeled as "an easy pawn".
 */
function describeBlunderLoss(entry, side, nextEntry = null) {
    if(!entry) return null;
    const oppColor = otherColor(side);
    const deltaCp = Number.isFinite(entry.deltaCp) ? entry.deltaCp : null;
    const movedTo = entry.move?.to || null;
    let bestCap = null;

    const afterBoard = safeChess(entry.fen);
    if(afterBoard && afterBoard.turn() === oppColor) {
        const oppLegal = afterBoard.moves({ verbose: true }).filter(m => m.captured);
        for(const cap of oppLegal) {
            const victimVal = PIECE_VALUES[cap.captured] || 0;
            if(victimVal <= 0) continue;
            const seeGain = pinAwareSee(entry.fen, cap.from, cap.to);
            if(seeGain <= 0) continue;
            // Skip hypothetical captures that leave the opponent's own queen/rook hanging immediately!
            const simAfterCap = safeChess(entry.fen);
            let simOk = false;
            try { simOk = Boolean(simAfterCap?.move(cap)); } catch { simOk = false; }
            if (simOk && nextEntry?.san !== cap.san) {
                const counterCaps = simAfterCap.moves({ verbose: true }).filter(cm => cm.captured && (PIECE_VALUES[cm.captured] || 0) >= 5);
                const allowsHugeCounter = counterCaps.some(cm => pinAwareSee(simAfterCap.fen(), cm.from, cm.to) >= 5);
                if (allowsHugeCounter) continue;
            }
            const netLoss = seeGain;
            const hitsJustMoved = Boolean(movedTo && cap.to === movedTo);
            const matchesActualNext = Boolean(nextEntry && nextEntry.color === oppColor && nextEntry.san === cap.san);
            if(
                !bestCap
                || netLoss > bestCap.netLoss
                || (netLoss === bestCap.netLoss && matchesActualNext && !bestCap.matchesActualNext)
                || (netLoss === bestCap.netLoss && matchesActualNext === bestCap.matchesActualNext && hitsJustMoved && !bestCap.hitsJustMoved)
                || (netLoss === bestCap.netLoss && matchesActualNext === bestCap.matchesActualNext && hitsJustMoved === bestCap.hitsJustMoved && victimVal > bestCap.victimVal)
            ) {
                bestCap = {
                    type: cap.captured,
                    square: cap.to,
                    captureSan: cap.san,
                    netLoss,
                    victimVal,
                    hitsJustMoved,
                    matchesActualNext
                };
            }
        }
    }

    // Fallback: inspect opponent's actual next capture if board probe wasn't available
    if(!bestCap && nextEntry && nextEntry.color === oppColor && nextEntry.move?.captured) {
        const vType = nextEntry.move.captured;
        const vVal = PIECE_VALUES[vType] || 0;
        const aVal = PIECE_VALUES[nextEntry.move.piece] || 0;
        if(vVal >= 3 && (deltaCp === null || deltaCp <= -200)) {
            bestCap = {
                type: vType,
                square: nextEntry.move.to,
                captureSan: nextEntry.san || nextEntry.move.san,
                netLoss: Math.max(vVal - aVal, deltaCp !== null && deltaCp <= -250 ? vVal : vVal - aVal),
                victimVal: vVal,
                hitsJustMoved: Boolean(movedTo && nextEntry.move.to === movedTo)
            };
        }
    }

    const capturedByMoverVal = entry.move?.captured ? (PIECE_VALUES[entry.move.captured] || 0) : 0;
    const adjustedNetLoss = bestCap ? (bestCap.netLoss - capturedByMoverVal) : 0;

    // STRICT FACTUAL GUARD: Only claim a piece drop when BOTH a concrete opponent capture
    // causing real net material loss (adjustedNetLoss >= 2) AND a matching eval drop
    // (deltaCp <= -250 when eval is present) confirm it — NEVER fabricate "dropped a piece"
    // from an eval swing alone (e.g. missed tactic or check like Bb5+ / Kxe6)!
    if(bestCap && adjustedNetLoss >= 2 && (deltaCp === null || deltaCp <= -250)) {
        const pName = PIECE_NAMES[bestCap.type] || 'piece';
        let scaleLabel = 'a full piece';
        if(bestCap.type === 'q' && adjustedNetLoss >= 6) scaleLabel = 'your queen';
        else if(bestCap.type === 'r' && adjustedNetLoss >= 4) scaleLabel = 'a full rook';
        else if(bestCap.type === 'r' && adjustedNetLoss >= 2) scaleLabel = 'the exchange';
        else if(bestCap.type === 'n' || bestCap.type === 'b') scaleLabel = 'a full piece';
        else if(adjustedNetLoss >= 5) scaleLabel = 'heavy material';
        const detail = `${scaleLabel} (your ${pName} on ${bestCap.square} to ${bestCap.captureSan})`;
        return Object.freeze({
            type: bestCap.type,
            square: bestCap.square,
            captureSan: bestCap.captureSan,
            netLoss: adjustedNetLoss,
            label: scaleLabel,
            detail
        });
    }

    // Never describe a >= 250 cp drop as merely "a pawn"
    if(bestCap && bestCap.type === 'p' && adjustedNetLoss === 1 && (deltaCp === null || deltaCp > -250)) {
        return Object.freeze({
            type: 'p',
            square: bestCap.square,
            captureSan: bestCap.captureSan,
            netLoss: 1,
            label: 'a pawn',
            detail: `a pawn on ${bestCap.square}`
        });
    }
    return null;
}

function resolveDebriefGameStatus(entries, side, explicitResult = null) {
    const lastEntry = entries.length ? entries[entries.length - 1] : null;
    const lastBoard = lastEntry?.boardInfo?.board || (lastEntry?.fen ? safeChess(lastEntry.fen) : null);
    if(lastBoard) {
        if(lastBoard.in_checkmate()) {
            const winner = otherColor(lastBoard.turn());
            return winner === side ? 'win' : 'loss';
        }
        if(lastBoard.in_stalemate() || lastBoard.in_draw()) {
            return 'draw';
        }
    }
    if(typeof explicitResult === 'string') {
        const norm = explicitResult.trim().toLowerCase();
        if(norm === 'win' || norm === 'loss' || norm === 'draw') return norm;
        return 'ongoing';
    }
    if(explicitResult && typeof explicitResult === 'object' && explicitResult.over) {
        if(explicitResult.winner === side) return 'win';
        if(explicitResult.winner && explicitResult.winner !== side) return 'loss';
        return 'draw';
    }
    return 'ongoing';
}

export class GameArcTracker {
    constructor({ playerColor = 'w' } = {}) {
        this.playerColor = playerColor === 'b' ? 'b' : 'w';
        this.reset({ playerColor: this.playerColor });
    }

    reset({ playerColor = this.playerColor } = {}) {
        this.playerColor = playerColor === 'b' ? 'b' : 'w';
        this.entries = [];
        this.phase = 'opening';
        this.transitions = [];
        this.turningPoints = [];
        this.lastPhaseTransition = null;
    }

    recordPly(rawEntry = {}) {
        const prevEntry = this.entries.length ? this.entries[this.entries.length - 1] : null;
        const ply = Number.isInteger(rawEntry.ply) && rawEntry.ply > 0 ? rawEntry.ply : this.entries.length + 1;
        const beforeFen = rawEntry.beforeFen || rawEntry.last?.fen || prevEntry?.fen || null;
        const fen = rawEntry.fen || null;
        const move = resolvePlayedMove(
            beforeFen,
            fen,
            rawEntry.uci || rawEntry.last?.uci,
            rawEntry.san || rawEntry.last?.san
        );
        const boardInfo = inspectBoard(fen);
        const beforeInfo = inspectBoard(beforeFen);
        const color = rawEntry.color || rawEntry.mover || rawEntry.side || move?.color || (boardInfo ? otherColor(boardInfo.turn) : (ply % 2 === 1 ? 'w' : 'b'));
        const moveNumber = Number.isInteger(rawEntry.moveNumber)
            ? rawEntry.moveNumber
            : (beforeInfo?.fullmove || Math.ceil(ply / 2));

        const evalCp = Number.isFinite(rawEntry.evalCp) ? rawEntry.evalCp : null;
        const prevEvalCp = Number.isFinite(rawEntry.prevEvalCp)
            ? rawEntry.prevEvalCp
            : (prevEntry && Number.isFinite(prevEntry.evalCp) ? prevEntry.evalCp : null);
        const deltaCp = Number.isFinite(rawEntry.deltaCp)
            ? rawEntry.deltaCp
            : (evalCp !== null && prevEvalCp !== null ? evalCp - prevEvalCp : null);

        const prevPhase = this.entries.length ? this.phase : null;
        const nextPhase = fen ? detectGamePhase(fen, { ply, previousPhase: prevPhase }) : this.phase;
        let phaseTransition = null;
        if(prevPhase && nextPhase !== prevPhase) {
            phaseTransition = Object.freeze({
                from: prevPhase,
                to: nextPhase,
                ply,
                moveNumber,
                summary: nextPhase === 'middlegame'
                    ? 'The game just crossed from opening development into the middlegame: shift from routine development to concrete targets and plans.'
                    : 'Queens or heavy material have left and the game just crossed into the endgame: activate your king and prioritize passed pawns.'
            });
            this.transitions.push(phaseTransition);
        }
        this.phase = nextPhase;
        this.lastPhaseTransition = phaseTransition;

        const legalMoveCount = beforeInfo?.board ? beforeInfo.board.moves().length : null;
        const isForcedOnlyMove = legalMoveCount === 1;
        const winProbBefore = prevEvalCp !== null ? Number(cpToWinProb(prevEvalCp).toFixed(2)) : null;
        const winProbAfter = evalCp !== null ? Number(cpToWinProb(evalCp).toFixed(2)) : null;
        const wpLoss = (winProbBefore !== null && winProbAfter !== null)
            ? Number(Math.max(0, winProbBefore - winProbAfter).toFixed(2))
            : null;

        const entry = {
            ply,
            moveNumber,
            color,
            mover: color,
            side: color,
            fen,
            beforeFen,
            move,
            san: move?.san || rawEntry.san || rawEntry.last?.san || '',
            uci: move ? (move.from + move.to + (move.promotion || '')) : (rawEntry.uci || rawEntry.last?.uci || ''),
            evalCp,
            prevEvalCp,
            deltaCp,
            legalMoveCount,
            isForcedOnlyMove,
            winProbBefore,
            winProbAfter,
            wpLoss,
            label: rawEntry.label || rawEntry.last?.label || '',
            bestUci: rawEntry.bestUci || rawEntry.last?.bestUci || '',
            moveTimeMs: Number.isFinite(rawEntry.moveTimeMs) ? rawEntry.moveTimeMs : null,
            phase: nextPhase,
            boardInfo,
            beforeInfo
        };
        this.entries.push(entry);

        this._maybeLogTurningPoint(entry);
        return this.snapshot();
    }

    /**
     * Recomputes eval-dependent fields (`deltaCp`, `winProbBefore`, `winProbAfter`, `wpLoss`)
     * when async Stockfish evaluation finishes after `recordPly(...)`, and logs turning points accurately.
     */
    updateEntryEval(plyOrFen, { evalCp = null, prevEvalCp = null, bestUci = '' } = {}) {
        const entry = typeof plyOrFen === 'number'
            ? this.entries.find(e => e.ply === plyOrFen)
            : [...this.entries].reverse().find(e => e.fen === plyOrFen);
        if (!entry) return false;
        if (Number.isFinite(evalCp)) entry.evalCp = Math.round(evalCp);
        if (Number.isFinite(prevEvalCp)) entry.prevEvalCp = Math.round(prevEvalCp);
        if (bestUci && !entry.bestUci) entry.bestUci = bestUci;
        if (entry.evalCp !== null && entry.prevEvalCp !== null) {
            entry.deltaCp = entry.evalCp - entry.prevEvalCp;
            entry.winProbBefore = Number(cpToWinProb(entry.prevEvalCp).toFixed(2));
            entry.winProbAfter = Number(cpToWinProb(entry.evalCp).toFixed(2));
            entry.wpLoss = Number(Math.max(0, entry.winProbBefore - entry.winProbAfter).toFixed(2));
        }
        const alreadyLogged = this.turningPoints.some(tp => tp.ply === entry.ply);
        if (!alreadyLogged) this._maybeLogTurningPoint(entry);
        return true;
    }

    _maybeLogTurningPoint(entry) {
        if(entry.isForcedOnlyMove) return;
        if(entry.winProbBefore !== null && entry.winProbBefore <= 8 && entry.winProbAfter !== null && entry.winProbAfter <= 8) return;
        const absDelta = entry.deltaCp !== null ? Math.abs(entry.deltaCp) : 0;
        const isBlunderLabel = /\bblunder\b/i.test(entry.label);
        const isMissedWin = entry.color === this.playerColor
            && entry.prevEvalCp !== null && entry.prevEvalCp >= 200
            && entry.evalCp !== null && entry.evalCp >= -40 && entry.evalCp <= 50;
        const isComeback = entry.prevEvalCp !== null && entry.prevEvalCp <= -180
            && entry.evalCp !== null && entry.evalCp >= -40;
        const isMajorSwing = absDelta >= 180;

        if(!isMajorSwing && !isMissedWin && !isComeback && !isBlunderLabel) return;

        let kind = 'eval_swing';
        if(isMissedWin) kind = 'missed_win';
        else if(isComeback) kind = 'comeback';
        else if(entry.deltaCp !== null && entry.deltaCp <= -180) kind = entry.color === this.playerColor ? 'player_blunder' : 'opponent_breakthrough';
        else if(entry.deltaCp !== null && entry.deltaCp >= 180) kind = entry.color === this.playerColor ? 'player_breakthrough' : 'opponent_blunder';
        else if(isBlunderLabel) kind = entry.color === this.playerColor ? 'player_blunder' : 'opponent_blunder';

        const isPlayerEntry = entry.color === this.playerColor;
        const moveNum = humanMoveNum(entry.ply);
        const ownedMoveTag = entry.san
            ? (isPlayerEntry ? `your move ${entry.san} (move ${moveNum})` : `opponent's move ${entry.san} (move ${moveNum})`)
            : formatMoveLabel(entry);
        const isLosingEval = entry.evalCp !== null && entry.evalCp <= -150;
        let summary;
        if(kind === 'missed_win') summary = `Missed winning edge with ${ownedMoveTag}.`;
        else if(kind === 'comeback') summary = `Momentum swung back into the fight on ${ownedMoveTag}.`;
        else if(kind === 'player_blunder') summary = `Major eval drop on ${ownedMoveTag}.`;
        else if(kind === 'player_breakthrough') {
            summary = isLosingEval
                ? `Fighting defense on ${ownedMoveTag}, though you were still behind.`
                : `Key moment: your strongest turning point was ${entry.san || formatMoveLabel(entry)}.`;
        } else if(kind === 'opponent_blunder') {
            summary = isLosingEval
                ? `Opponent slipped on ${ownedMoveTag}, offering a fighting chance while you were still behind.`
                : `Opponent gave away a major opening on ${ownedMoveTag}.`;
        } else summary = `Sharp turning point on ${ownedMoveTag}.`;

        this.turningPoints.push(Object.freeze({
            ply: entry.ply,
            moveNumber: entry.moveNumber,
            color: entry.color,
            mover: entry.color,
            side: entry.color,
            san: entry.san,
            kind,
            prevEvalCp: entry.prevEvalCp,
            evalCp: entry.evalCp,
            deltaCp: entry.deltaCp,
            magnitude: Math.max(absDelta, isMissedWin ? 240 : isBlunderLabel ? 200 : 180),
            summary
        }));
    }

    detectTrajectory(side = this.playerColor) {
        const recent = this.entries.filter(e => e.color === side && e.move).slice(-4);
        if(recent.length < 2) {
            return Object.freeze({
                theme: 'early_setup',
                side,
                label: 'Opening Setup',
                evidence: 'Too few moves recorded yet to establish a multi-move pattern.',
                spanPlies: recent.length
            });
        }

        const spanPlies = recent[recent.length - 1].ply - recent[0].ply + 1;
        const last3 = recent.slice(-3);
        const forwardDir = side === 'w' ? 1 : -1;
        const homeRank = side === 'w' ? '1' : '8';
        const enemyColor = otherColor(side);

        const isPlayerSide = side === this.playerColor;
        // 1. Aimless shuffling / back-and-forth oscillation
        let oscillation = false;
        for(let i = 1; i < recent.length; i++) {
            const a = recent[i - 1].move, b = recent[i].move;
            if(a.piece === b.piece && a.to === b.from && b.to === a.from && !a.captured && !b.captured) {
                oscillation = true;
                break;
            }
        }
        const sameNonPawnPiece = last3.length === 3
            && last3.every(e => e.move.piece === last3[0].move.piece && e.move.piece !== 'p' && !e.move.captured && !/[+#]$/.test(e.move.san))
            && (last3[2].evalCp === null || last3[0].evalCp === null || last3[2].evalCp <= last3[0].evalCp + 30);
        if(oscillation || sameNonPawnPiece) {
            return Object.freeze({
                theme: 'aimless_shuffling',
                side,
                label: 'Aimless Shuffling',
                evidence: isPlayerSide
                    ? 'You have been moving the same piece back and forth without a clear target.'
                    : 'Your opponent has been moving the same piece back and forth without a clear target.',
                spanPlies
            });
        }

        // 2. Aggressive king hunt
        const kingHuntMoves = last3.filter(e => {
            const enemyKing = enemyColor === 'w' ? e.boardInfo?.whiteKing : e.boardInfo?.blackKing;
            const nearEnemyKing = enemyKing && e.move.piece !== 'k' && chebyshev(e.move.to, enemyKing) <= 2;
            const isCheck = /[+#]$/.test(e.move.san);
            return isCheck || nearEnemyKing;
        });
        if(kingHuntMoves.length >= 2 && kingHuntMoves.some(e => /[+#]$/.test(e.move.san) || e.move.captured)) {
            return Object.freeze({
                theme: 'aggressive_king_hunt',
                side,
                label: 'Aggressive King Hunt',
                evidence: isPlayerSide
                    ? 'You have been piling pressure straight toward their king.'
                    : 'Your opponent has been piling pressure straight toward your king.',
                spanPlies
            });
        }

        // 3. Kingside pawn storm
        const kingsidePawns = recent.filter(e => e.move.piece === 'p' && 'fgh'.includes(e.move.from[0])
            && (rankNum(e.move.to) - rankNum(e.move.from)) * forwardDir > 0);
        if(kingsidePawns.length >= 2) {
            return Object.freeze({
                theme: 'kingside_pawn_storm',
                side,
                label: 'Kingside Pawn Storm',
                evidence: isPlayerSide
                    ? 'You have been pushing your kingside pawns forward aggressively.'
                    : 'Your opponent has been pushing kingside pawns forward toward your king.',
                spanPlies
            });
        }

        // 4. Queenside expansion
        const queensidePawns = recent.filter(e => e.move.piece === 'p' && 'abc'.includes(e.move.from[0])
            && (rankNum(e.move.to) - rankNum(e.move.from)) * forwardDir > 0);
        if(queensidePawns.length >= 2) {
            return Object.freeze({
                theme: 'queenside_expansion',
                side,
                label: 'Queenside Expansion',
                evidence: isPlayerSide
                    ? 'You have been steadily claiming space on the queenside.'
                    : 'Your opponent has been expanding steadily on the queenside.',
                spanPlies
            });
        }

        // 5. Endgame king march
        const latestPhase = recent[recent.length - 1].phase;
        if(latestPhase === 'endgame') {
            const kingSteps = last3.filter(e => e.move.piece === 'k'
                && (centerDistance(e.move.to) < centerDistance(e.move.from)
                    || (rankNum(e.move.to) - rankNum(e.move.from)) * forwardDir > 0));
            if(kingSteps.length >= 2) {
                return Object.freeze({
                    theme: 'endgame_king_march',
                    side,
                    label: 'Active Endgame King March',
                    evidence: isPlayerSide
                        ? 'You have been marching your king actively into the endgame fight.'
                        : 'Your opponent has been marching their king actively into the endgame fight.',
                    spanPlies
                });
            }
        }

        // 6. Desperate defense
        const latestEval = recent[recent.length - 1].evalCp;
        const defensiveMoves = last3.filter(e =>
            e.move.piece === 'k'
            || e.beforeInfo?.inCheck
            || (e.move.piece !== 'p' && (rankNum(e.move.to) - rankNum(e.move.from)) * forwardDir < 0));
        if(latestEval !== null && latestEval <= -180 && defensiveMoves.length >= 2) {
            return Object.freeze({
                theme: 'desperate_defense',
                side,
                label: 'Under Heavy Pressure',
                evidence: isPlayerSide
                    ? 'You have been pushed onto defensive retreats under heavy pressure.'
                    : 'Your opponent has been forced back onto defense under heavy pressure.',
                spanPlies
            });
        }

        // 7. Solid development wave (opening)
        if(latestPhase === 'opening') {
            const developedPieces = new Set();
            let castledNow = false;
            for(const e of last3) {
                if(/[kq]/.test(e.move.flags)) castledNow = true;
                else if((e.move.piece === 'n' || e.move.piece === 'b') && e.move.from[1] === homeRank) {
                    developedPieces.add(`${e.move.piece}@${e.move.from}`);
                }
            }
            if(developedPieces.size >= 2 || (developedPieces.size >= 1 && castledNow)) {
                return Object.freeze({
                    theme: 'solid_development_wave',
                    side,
                    label: 'Coordinated Development Wave',
                    evidence: isPlayerSide
                        ? `You have been bringing fresh pieces out${castledNow ? ' and getting your king castled' : ''} smoothly.`
                        : `Your opponent has been developing smoothly${castledNow ? ' and castling early' : ''}.`,
                    spanPlies
                });
            }
        }

        // 8. Central push / break (strictly central c/d/e/f files challenging the center — never flank tempo pushes like h6/a6!)
        const centralPawns = last3.filter(e =>
            e.move.piece === 'p'
            && 'cdef'.includes(e.move.from[0])
            && (isCentralPawnBreakEntry(e) || CENTER_SQUARES.has(e.move.to))
        );
        if(centralPawns.length >= 2) {
            return Object.freeze({
                theme: 'central_break_push',
                side,
                label: 'Central Pawn Push',
                evidence: isPlayerSide
                    ? 'You have been fighting actively for central space.'
                    : 'Your opponent has been fighting actively for central space.',
                spanPlies
            });
        }

        return Object.freeze({
            theme: 'quiet_maneuvering',
            side,
            label: 'Quiet Maneuvering',
            evidence: isPlayerSide
                ? 'Steady repositioning over recent moves.'
                : 'Your opponent has been quietly repositioning.',
            spanPlies
        });
    }

    findRootCauses(side = this.playerColor, lookbackPlies = 16) {
        if(this.entries.length < 2) return [];
        const current = this.entries[this.entries.length - 1];
        const currentInfo = current.boardInfo;
        const enemyColor = otherColor(side);
        const sliderHit = sliderAttacksKingZone(currentInfo, side);
        const kingInCheck = Boolean(currentInfo?.inCheck && currentInfo.turn === side);
        const evalDrop = current.deltaCp !== null && current.deltaCp <= -120;
        const badEval = current.evalCp !== null && current.evalCp <= -150;
        const badGrade = /\b(?:blunder|mistake)\b/i.test(current.label) && current.color === side;
        const nearKingThreat = enemyNearKingZone(currentInfo, side);
        const weakPawnTarget = enemyTargetsWeakKingOrC7F7(currentInfo, side);
        const crisis = kingInCheck || Boolean(sliderHit) || evalDrop || badEval || badGrade;

        const startIdx = Math.max(0, this.entries.length - 1 - lookbackPlies);
        const windowEntries = this.entries.slice(startIdx, this.entries.length - 1);
        const fullWindow = this.entries.slice(startIdx);
        const sideWindow = windowEntries.filter(e => e.color === side && e.move);
        const causes = [];
        const seenIds = new Set();

        const pushCause = cause => {
            if(seenIds.has(cause.causeId)) return;
            seenIds.add(cause.causeId);
            causes.push(Object.freeze(cause));
        };

        // 1. Dark/Light-squared fianchetto bishop trade leaving color-complex holes around the king
        //    (Checked BEFORE king_shield_weakened so a normal g6+Bg7 fianchetto followed by trading Bg7 reports the true dark-square hole root cause!)
        const fianchettoPawnSquares = new Set();
        if(currentInfo) {
            const kingSqNow = side === 'w' ? currentInfo.whiteKing : currentInfo.blackKing;
            const fianchettoSpecs = side === 'b'
                ? [
                    { bishopSq: 'g7', pawnSq: 'g6', dark: true, wing: 'kingside' },
                    { bishopSq: 'b7', pawnSq: 'b6', dark: false, wing: 'queenside' }
                ]
                : [
                    { bishopSq: 'g2', pawnSq: 'g3', dark: false, wing: 'kingside' },
                    { bishopSq: 'b2', pawnSq: 'b3', dark: true, wing: 'queenside' }
                ];
            for(const spec of fianchettoSpecs) {
                const hadFianchettoBishop = fullWindow.some(e =>
                    (e.beforeInfo?.board.get(spec.bishopSq)?.type === 'b' && e.beforeInfo?.board.get(spec.bishopSq)?.color === side)
                    || (e.boardInfo?.board.get(spec.bishopSq)?.type === 'b' && e.boardInfo?.board.get(spec.bishopSq)?.color === side)
                );
                if(hadFianchettoBishop) fianchettoPawnSquares.add(spec.pawnSq);
                const pendingInv = pendingColorComplexInvader(currentInfo, side, spec.dark);
                const ownSameColorBishops = currentInfo.byColor[side].filter(p => p.type === 'b' && isDarkSquare(p.square) === spec.dark);
                const midExchangeNow = ownSameColorBishops.length === 1
                    && pendingInv
                    && pendingInv.square === ownSameColorBishops[0].square;
                if(ownSameColorBishops.length > 0 && !midExchangeNow) continue;
                const hasFianchettoPawn = currentInfo.board.get(spec.pawnSq)?.type === 'p'
                    && currentInfo.board.get(spec.pawnSq)?.color === side;
                if(!hasFianchettoPawn && !hadFianchettoBishop) continue;

                // Confirm that bishop was actually traded off (or is mid-exchange on `h6`/`h3` right before Qxh6!) in the recent window
                const tradeEntry = [...fullWindow].reverse().find(e =>
                    e.move && (
                        (e.color === side && e.move.piece === 'b' && e.move.captured && isDarkSquare(e.move.from) === spec.dark)
                        || (e.color === enemyColor && e.move.captured === 'b' && isDarkSquare(e.move.to) === spec.dark)
                    )
                );
                if(!tradeEntry) continue;

                // Check if enemy queen or bishop now occupies or can immediately invade that weakened color complex near our king
                const invader = kingSqNow
                    ? (currentInfo.byColor[enemyColor].find(p =>
                        (p.type === 'q' || p.type === 'b')
                        && isDarkSquare(p.square) === spec.dark
                        && chebyshev(p.square, kingSqNow) <= 2
                    ) || pendingInv)
                    : null;
                if(invader || crisis) {
                    const colorWord = spec.dark ? 'dark' : 'light';
                    const invaderName = invader ? (invader.type === 'q' ? 'queen' : 'bishop') : 'pieces';
                    pushCause({
                        causeId: 'color_complex_holes',
                        originPly: tradeEntry.ply,
                        originMove: tradeEntry.san,
                        currentPly: current.ply,
                        summary: `Trading off your fianchettoed ${colorWord}-squared bishop earlier left the ${colorWord} squares around your king wide open for their ${invaderName}.`,
                        evidence: `Fianchetto ${colorWord}-squared bishop traded around move ${tradeEntry.moveNumber} (${tradeEntry.san}), leaving weak ${colorWord} squares near ${kingSqNow || 'your king'}.`
                    });
                    break;
                }
            }
        }

        // 2. Earlier king-shield pawn push exposing the king's diagonal or file (e.g. f6/g5 or f3/g4 -> Qh5+/Qh4#)
        const exposedKingDiag = hasExposedKingDiagonal(currentInfo, side);
        const fullSideWindow = fullWindow.filter(e => e.color === side && e.move);
        const shieldPushes = fullSideWindow.filter(e => {
            if(e.move.piece !== 'p' || e.move.captured) return false;
            // Exclude a standard one-square fianchetto pawn push (g6/g3/b6/b3) that was paired with fianchettoing the bishop
            if(fianchettoPawnSquares.has(e.move.to)) return false;
            const kingSq = side === 'w' ? e.beforeInfo?.whiteKing : e.beforeInfo?.blackKing;
            return isKingShieldFile(e.move.from[0], kingSq);
        });
        if(shieldPushes.length && (crisis || nearKingThreat || exposedKingDiag)) {
            const recentShields = shieldPushes.slice(-2);
            const pushNames = recentShields.map(e => e.san);
            const pushList = pushNames.length === 2 ? `${pushNames[0]} and ${pushNames[1]}` : pushNames[0];
            const kingSqNow = side === 'w' ? currentInfo?.whiteKing : currentInfo?.blackKing;
            const uncastledDiag = kingSqNow === (side === 'w' ? 'e1' : 'e8')
                && recentShields.some(e => e.move.from[0] === 'f' || e.move.from[0] === 'g');
            const lineDesc = uncastledDiag
                ? `the ${side === 'w' ? 'e1-h4' : 'e8-h5'} diagonal`
                : (sliderHit ? `the ${sliderHit.line} toward your king` : 'the pawn shield around your king');
            const pushedBothFG = recentShields.some(e => e.move.from[0] === 'f') && recentShields.some(e => e.move.from[0] === 'g');
            const pushDesc = pushedBothFG ? `your f- and g-pawns (${pushList})` : pushList;
            const shelterClause = pushedBothFG && uncastledDiag
                ? `stripped your king's shelter and opened ${lineDesc}`
                : `opened ${lineDesc}`;
            pushCause({
                causeId: 'king_shield_weakened',
                originPly: recentShields[0].ply,
                originMove: pushList,
                currentPly: current.ply,
                summary: `Pushing ${pushDesc} earlier ${shelterClause}.`,
                evidence: `Earlier shield pawn push (${pushList}) weakened king cover before the current pressure at ply ${current.ply}.`
            });
        }

        // 3. Uncastled king caught in an opening center (player side)
        const currentKing = side === 'w' ? currentInfo?.whiteKing : currentInfo?.blackKing;
        const startKingSq = side === 'w' ? 'e1' : 'e8';
        const oppCastledNow = enemyColor === 'w' ? Boolean(currentInfo?.whiteCastled) : Boolean(currentInfo?.blackCastled);
        const centerOpenNow = openCenterFiles(currentInfo);
        const recentCenterCapture = fullWindow.slice(-4).some(e =>
            e.move && e.move.captured && ('de'.includes(e.move.to[0]) || 'de'.includes(e.move.from[0]))
        );
        // Require castling asymmetry (opponent already castled) OR move 9+ OR crisis — avoids nagging on sharp move 6-8 mutual-uncastled theory like ...d5!
        const castlingLagTrigger = oppCastledNow || current.moveNumber >= 9 || crisis;
        if(currentKing === startKingSq && (current.moveNumber >= 6 || current.ply >= 10) && castlingLagTrigger && (centerOpenNow || recentCenterCapture || crisis)) {
            const castleSkip = sideWindow.find(e => {
                if(!e.beforeFen || e.move.captured) return false;
                const b = safeChess(e.beforeFen);
                const canCastle = b && b.moves({ verbose: true }).some(m => /[kq]/.test(m.flags));
                return canCastle && !/[kq]/.test(e.move.flags) && e.move.piece === 'p' && 'ahfg'.includes(e.move.from[0]);
            });

            if(castleSkip || current.moveNumber >= 7 || recentCenterCapture) {
                const origin = castleSkip || sideWindow[0];
                const dFileOpen = currentInfo && currentInfo.pieces.filter(p => p.type === 'p' && p.square[0] === 'd').length === 0;
                const eFileOpen = currentInfo && currentInfo.pieces.filter(p => p.type === 'p' && p.square[0] === 'e').length === 0;
                const fileNote = dFileOpen ? ' while the d-file opened' : eFileOpen ? ' while the e-file opened' : ' while the middle opened';
                pushCause({
                    causeId: 'skipped_castling',
                    originPly: origin ? origin.ply : 1,
                    originMove: origin ? origin.san : '',
                    currentPly: current.ply,
                    summary: castleSkip
                        ? `Skipping castling around move ${castleSkip.moveNumber} (${castleSkip.san}) left your king uncastled on ${startKingSq}${fileNote}.`
                        : `Keeping your king uncastled in the center on ${startKingSq}${fileNote} left your pieces overloaded.`,
                    evidence: `King remained on ${startKingSq} at move ${current.moveNumber} while central lines opened.`
                });
            }
        }

        // 4. Early queen sortie / development lag while minor pieces stay on rank 1/8
        const homeRank = side === 'w' ? '1' : '8';
        const earlyQueenMoves = sideWindow.filter(e =>
            e.move.piece === 'q' && e.moveNumber <= 8
            && (hasHomeMinorLag(e.beforeInfo, side) || hasHomeMinorLag(currentInfo, side))
        );
        const queenLeftHomeEarly = earlyQueenMoves.some(e => e.move.from[1] === homeRank);
        const oppCastled = enemyColor === 'w' ? currentInfo?.whiteCastled : currentInfo?.blackCastled;
        const devLagNow = hasHomeMinorLag(currentInfo, side);
        if(queenLeftHomeEarly && devLagNow && (crisis || earlyQueenMoves.length >= 2 || Boolean(weakPawnTarget) || oppCastled)) {
            const firstQ = earlyQueenMoves[0];
            const moveList = earlyQueenMoves.slice(0, 2).map(e => e.san).join(' and ');
            const targetNote = weakPawnTarget
                ? (weakPawnTarget.attacker === 'n'
                    ? `, letting their knight jump in toward ${weakPawnTarget.target}`
                    : `, letting them gain tempo and target ${weakPawnTarget.target}`)
                : '';
            pushCause({
                causeId: 'early_queen_exposure',
                originPly: firstQ.ply,
                originMove: moveList,
                currentPly: current.ply,
                summary: earlyQueenMoves.length >= 2
                    ? `Moving your queen early (${moveList}) fell behind in development${targetNote || ', letting them gain tempo'}.`
                    : `Moving your queen out early with ${firstQ.san} on move ${firstQ.moveNumber} fell behind in development${targetNote}.`,
                evidence: `Early queen sortie (${moveList}) while minor pieces remained on the back rank created a development deficit by ply ${current.ply}.`
            });
        }

        // 5. Repeated moves with the same piece in opening causing development lag
        if(crisis && current.ply <= 24 && devLagNow) {
            const moveCounts = new Map();
            const firstRepeat = [];
            for(const e of sideWindow) {
                if(e.move.piece === 'p' || e.move.piece === 'k') continue;
                const prevTo = moveCounts.get(e.move.piece);
                if(prevTo && prevTo === e.move.from && !e.move.captured) {
                    firstRepeat.push(e);
                }
                moveCounts.set(e.move.piece, e.move.to);
            }
            if(firstRepeat.length) {
                const origin = firstRepeat[0];
                pushCause({
                    causeId: 'repeated_piece_dev_lag',
                    originPly: origin.ply,
                    originMove: origin.san,
                    currentPly: current.ply,
                    summary: `Moving the same piece again (${origin.san} on move ${origin.moveNumber}) left your back-rank pieces behind in development.`,
                    evidence: `Repeated piece movement while minor pieces stayed on the back rank created a development deficit by ply ${current.ply}.`
                });
            }
        }

        // 6. Player opening the center against an opponent's uncastled king (positive narrative payoff, e.g. ...d5 vs Ke1!)
        if(current.color === side && current.move && current.moveNumber >= 6 && !crisis) {
            const oppKingSq = enemyColor === 'w' ? currentInfo?.whiteKing : currentInfo?.blackKing;
            const oppStartKingSq = enemyColor === 'w' ? 'e1' : 'e8';
            const isCentralStrike = current.move.piece === 'p' && 'de'.includes(current.move.to[0]) && CENTER_SQUARES.has(current.move.to);
            const sideDeveloped = (side === 'w' ? currentInfo?.whiteHomeMinors : currentInfo?.blackHomeMinors) <= 2;
            if(oppKingSq === oppStartKingSq && isCentralStrike && sideDeveloped) {
                pushCause({
                    causeId: 'punishing_uncastled_king',
                    originPly: current.ply,
                    originMove: current.san,
                    currentPly: current.ply,
                    summary: `Striking in the center with ${current.san} punishes their uncastled king still stuck on ${oppStartKingSq}.`,
                    evidence: `Central pawn break ${current.san} on move ${current.moveNumber} opens lines against the uncastled enemy king on ${oppStartKingSq}.`
                });
            }
        }

        return causes;
    }

    computeMomentum() {
        const withEval = this.entries.filter(e => e.evalCp !== null).slice(-4);
        if(withEval.length < 2) return 'balanced';
        const net = withEval[withEval.length - 1].evalCp - withEval[0].evalCp;
        const latest = withEval[withEval.length - 1].evalCp;
        const first = withEval[0].evalCp;
        if(net <= -250) return 'collapsing';
        if(net <= -100) return 'slipping';
        if(first <= -150 && net >= 120) return 'recovering';
        if(net >= 150 || (latest >= 200 && net >= 60)) return 'surging';
        return 'balanced';
    }

    buildGameDebrief(playerColorOrOpts = this.playerColor, options = {}) {
        const opts = (playerColorOrOpts && typeof playerColorOrOpts === 'object')
            ? playerColorOrOpts
            : (options && typeof options === 'object' ? options : {});
        const rawColor = (playerColorOrOpts && typeof playerColorOrOpts === 'object')
            ? (playerColorOrOpts.playerColor || this.playerColor)
            : playerColorOrOpts;
        const side = rawColor === 'b' ? 'b' : 'w';
        const opponentColor = otherColor(side);
        const oppSideName = opponentColor === 'w' ? 'White' : 'Black';
        const entryOwner = e => e.mover || e.side || e.color;
        const plyCount = this.entries.length;
        const lastRecordedPly = plyCount ? this.entries[plyCount - 1].ply : 0;
        const throughMove = lastRecordedPly > 0 ? humanMoveNum(lastRecordedPly) : 0;
        const gameStatus = resolveDebriefGameStatus(this.entries, side, opts.result ?? null);
        const isFinished = gameStatus === 'win' || gameStatus === 'loss' || gameStatus === 'draw';

        // 0. Honest guard for empty games (0 plies played): NEVER say "Good battle" on an empty board!
        if(plyCount === 0) {
            const emptySummary = 'No moves have been played yet. Play a few moves first, then click Review game to walk through the key moments.';
            return Object.freeze({
                tooEarly: true,
                plyCount: 0,
                openingName: '',
                playerColor: side,
                opponentColor,
                opponentSideName: oppSideName,
                result: 'ongoing',
                isFinished: false,
                throughMove: 0,
                statusLead: 'No moves played yet',
                turningPoints: Object.freeze([]),
                turningPoint: null,
                turningPointContext: '',
                biggestMistake: null,
                opponentBlunders: Object.freeze([]),
                playerBlunderCount: 0,
                castledMove: null,
                queensOffMove: null,
                rootCause: null,
                takeawayHabit: '',
                reviewSlides: Object.freeze([]),
                retrievalPrompt: '',
                summary: emptySummary
            });
        }

        const openingName = detectOpeningNameFromEntries(this.entries);
        const openingTag = openingName ? ` (${openingName})` : '';
        const statusLead = !isFinished
            ? (throughMove > 0 ? `So far through move ${throughMove}${openingTag}` : `So far in this game${openingTag}`)
            : (gameStatus === 'win'
                ? `In this win${openingName ? ` from the ${openingName}` : ''}`
                : (gameStatus === 'loss'
                    ? `In this loss${openingName ? ` from the ${openingName}` : ''}`
                    : `In this draw${openingName ? ` from the ${openingName}` : ''}`));
        const entryByPly = new Map(this.entries.map(e => [e.ply, e]));

        // Detect trivial equal/automatic recaptures (e.g. 16...Bxh6 17.Qxh6 or final-ply 27.Bxe6 28.Qxe6)
        // AND routine neutral trades immediately recaptured on the next ply (e.g. 6...dxe4 7.Bxe4, 13.Bxe7 Qxe7, 14.exf5 Bxf5)
        // so debrief NEVER crowns a routine neutral capture as the game's "key turning point"!
        const isTrivialRecapture = e => {
            if(!e || !e.san) return false;
            if(e.san.includes('#')) return false;
            if(e.deltaCp !== null && Math.abs(e.deltaCp) >= 80) return false;
            const prev = entryByPly.get(e.ply - 1);
            if(!prev) return false;
            const curCap = Boolean(e.move ? e.move.captured : /x/.test(e.san));
            const prevCap = Boolean(prev.move ? prev.move.captured : /x/.test(prev.san || ''));
            if(!curCap || !prevCap) return false;
            const curTo = e.move?.to || (e.san.match(/([a-h][1-8])/)?.[1] || '');
            const prevTo = prev.move?.to || ((prev.san || '').match(/([a-h][1-8])/)?.[1] || '');
            return Boolean(curTo && prevTo && curTo === prevTo);
        };
        const isRoutineNeutralCapture = e => {
            if(isTrivialRecapture(e)) return true;
            if(!e || !e.san || e.san.includes('#')) return false;
            if(e.deltaCp !== null && Math.abs(e.deltaCp) >= 80) return false;
            const curCap = Boolean(e.move ? e.move.captured : /x/.test(e.san));
            if(!curCap) return false;
            const next = entryByPly.get(e.ply + 1);
            if(!next) return false;
            const nextCap = Boolean(next.move ? next.move.captured : /x/.test(next.san || ''));
            if(!nextCap) return false;
            const curTo = e.move?.to || (e.san.match(/([a-h][1-8])/)?.[1] || '');
            const nextTo = next.move?.to || ((next.san || '').match(/([a-h][1-8])/)?.[1] || '');
            if(!curTo || !nextTo || curTo !== nextTo) return false;
            if(next.deltaCp !== null && Math.abs(next.deltaCp) >= 80) return false;
            // Preserve genuine kingside/queenside pawn-storm rips into an opponent's castled king shield (e.g. hxg6 vs O-O)
            const oppKingSq = opponentColor === 'w' ? e.beforeInfo?.whiteKing : e.beforeInfo?.blackKing;
            const oppCastled = opponentColor === 'w' ? Boolean(e.beforeInfo?.whiteCastled) : Boolean(e.beforeInfo?.blackCastled);
            const isPawnCap = e.move ? e.move.piece === 'p' : /^[a-h]x/.test(e.san);
            if(oppCastled && oppKingSq && isPawnCap && isKingShieldFile(curTo[0], oppKingSq)) {
                return false;
            }
            return true;
        };

        // STRICT SIDE-OWNERSHIP, FORCED-MOVE & WIN-PROBABILITY GUARD:
        // 1. NEVER blame a forced 1-legal-move reply (e.g. 31. Kg3 out of 30...Qg1+).
        // 2. NEVER blame a move when already dead-lost (winProbBefore <= 8% and winProbAfter <= 8%).
        // 3. Rank turning points by Lichess Win-Probability Loss (wpLoss) or verified net piece drop.
        const playerMistakes = this.entries
            .filter(e => {
                if(entryOwner(e) !== side) return false;
                if(e.isForcedOnlyMove) return false;
                if(e.winProbBefore !== null && e.winProbBefore <= 8 && e.winProbAfter !== null && e.winProbAfter <= 8) return false;
                if(e.wpLoss !== null && e.wpLoss < 6.5 && !allowsImmediateRoyalFork(e.fen, side)) return false;
                if(e.deltaCp !== null && e.deltaCp <= -150) return true;
                if(e.wpLoss !== null && e.wpLoss >= 14) return true;
                if(e.deltaCp !== null && e.deltaCp <= -80 && Boolean(allowsImmediateRoyalFork(e.fen, side))) return true;
                if(/\bblunder\b/i.test(e.label || '') && (e.deltaCp === null || e.deltaCp <= -80)) return true;
                if(e.deltaCp === null && e.fen) {
                    const nextE = entryByPly.get(e.ply + 1) || null;
                    if(describeBlunderLoss(e, side, nextE)) return true;
                    if(nextE && nextE.color !== side && /#$/.test(nextE.san || '')) return true;
                }
                return false;
            })
            .sort((a, b) => {
                if(a.wpLoss !== null && b.wpLoss !== null && Math.abs(b.wpLoss - a.wpLoss) >= 1) {
                    return b.wpLoss - a.wpLoss;
                }
                const aLoss = describeBlunderLoss(a, side, entryByPly.get(a.ply + 1) || null)?.netLoss || 0;
                const bLoss = describeBlunderLoss(b, side, entryByPly.get(b.ply + 1) || null)?.netLoss || 0;
                if(a.deltaCp === null && b.deltaCp === null && bLoss !== aLoss) return bLoss - aLoss;
                const aDelta = a.deltaCp !== null ? a.deltaCp : -(aLoss * 100 || 200);
                const bDelta = b.deltaCp !== null ? b.deltaCp : -(bLoss * 100 || 200);
                return (aDelta - bDelta) || (a.ply - b.ply);
            });

        const opponentBlunders = detectOpponentBlunders(this.entries, side, entryByPly, oppSideName);
        const castledEntry = this.entries.find(e => entryOwner(e) === side && e.move && /[kq]/.test(e.move.flags || ''));
        const castledMove = castledEntry ? humanMoveNum(castledEntry.ply) : null;
        const queensOffEntry = this.entries.find(e => e.beforeInfo && e.boardInfo && e.beforeInfo.queens > 0 && e.boardInfo.queens === 0);
        const queensOffMove = queensOffEntry ? humanMoveNum(queensOffEntry.ply) : null;

        // 0b. Ultra-early opening guard (1-3 plies, ongoing, zero blunders from either side):
        // Don't manufacture a fake "turning point" on move 1 or 2!
        if(!isFinished && lastRecordedPly < 4 && playerMistakes.length === 0 && opponentBlunders.length === 0) {
            const moveLabel = plyCount === 1 ? '1 half-move is' : `${plyCount} moves are`;
            const earlySummary = `Only ${moveLabel} on the board so far${openingTag}. Play a few more moves and I can walk through the real turning points.`;
            return Object.freeze({
                tooEarly: true,
                plyCount,
                openingName,
                playerColor: side,
                opponentColor,
                opponentSideName: oppSideName,
                result: 'ongoing',
                isFinished: false,
                throughMove,
                statusLead,
                turningPoints: Object.freeze([]),
                turningPoint: null,
                turningPointContext: '',
                biggestMistake: null,
                opponentBlunders: Object.freeze([]),
                playerBlunderCount: 0,
                castledMove,
                queensOffMove,
                rootCause: null,
                takeawayHabit: '',
                reviewSlides: Object.freeze([]),
                retrievalPrompt: '',
                summary: earlySummary
            });
        }

        let biggestMistake = null;
        let selectedBestEntry = null;
        const topTurningPoints = [];

        if(playerMistakes.length > 0) {
            const worst = playerMistakes[0];
            const worstNext = entryByPly.get(worst.ply + 1) || null;
            const worstMoveNum = humanMoveNum(worst.ply);
            const worstLabel = `Your move ${worst.san} (move ${worstMoveNum})`;
            const worstMissedWin = worst.prevEvalCp !== null && worst.prevEvalCp >= 200
                && worst.evalCp !== null && worst.evalCp >= -40 && worst.evalCp <= 50;
            const worstRoyalFork = allowsImmediateRoyalFork(worst.fen, side);
            const worstLoss = describeBlunderLoss(worst, side, worstNext);
            const allowedMate = !worstLoss && worstNext && worstNext.color !== side && /#$/.test(worstNext.san || '')
                ? worstNext.san
                : '';
            const worstSummary = worstRoyalFork
                ? `The biggest turning point came when your move ${worst.san} (move ${worstMoveNum}) allowed ${worstRoyalFork.san}, forking your king and ${worstRoyalFork.targetType}.`
                : (worstLoss
                    ? `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which dropped ${formatBlunderLossPhrase(worstLoss)}.`
                    : (allowedMate
                        ? `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which walked into ${allowedMate}.`
                        : (worstMissedWin
                            ? `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which let a winning edge slip against ${oppSideName}.`
                            : (worst.evalCp !== null && worst.evalCp >= 100
                                ? `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which gave back part of your advantage against ${oppSideName}.`
                                : (worst.evalCp !== null && worst.evalCp > -50
                                    ? `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which let ${oppSideName} equalize.`
                                    : `The biggest turning point was ${worst.san} on move ${worstMoveNum}, which handed ${oppSideName} the advantage.`)))));
            biggestMistake = Object.freeze({
                ply: worst.ply,
                moveNumber: worstMoveNum,
                color: side,
                mover: side,
                side,
                san: worstLabel,
                rawSan: worst.san,
                fen: worst.fen,
                beforeFen: worst.beforeFen,
                from: worst.move?.from || '',
                to: worst.move?.to || '',
                bestUci: worst.bestUci || '',
                punishmentSan: worstNext?.san || worstLoss?.captureSan || '',
                punishmentFrom: worstNext?.move?.from || '',
                punishmentTo: worstNext?.move?.to || worstLoss?.square || '',
                kind: worstMissedWin ? 'missed_win' : 'player_blunder',
                prevEvalCp: worst.prevEvalCp,
                evalCp: worst.evalCp,
                deltaCp: worst.deltaCp,
                wpLoss: worst.wpLoss,
                lostMaterial: worstLoss,
                summary: worstSummary
            });

            // Always keep the BIGGEST turning point first, followed naturally by at most 1 distinct real slip
            const pickedMistakes = [];
            for(const m of playerMistakes) {
                if(pickedMistakes.length >= 2) break;
                if(pickedMistakes.some(existing => Math.abs(existing.ply - m.ply) <= 2)) continue;
                pickedMistakes.push(m);
            }

            for(const m of pickedMistakes) {
                const mNext = entryByPly.get(m.ply + 1) || null;
                const mMoveNum = humanMoveNum(m.ply);
                const labeledSan = `Your move ${m.san} (move ${mMoveNum})`;
                const isMissedWin = m.prevEvalCp !== null && m.prevEvalCp >= 200
                    && m.evalCp !== null && m.evalCp >= -40 && m.evalCp <= 50;
                const isWorst = m.ply === worst.ply;
                const mFork = isWorst ? worstRoyalFork : allowsImmediateRoyalFork(m.fen, side);
                const mLoss = isWorst ? worstLoss : describeBlunderLoss(m, side, mNext);
                const timingLead = m.ply < worst.ply ? 'Earlier' : 'Later';
                const alreadyBehindBefore = m.prevEvalCp !== null && m.prevEvalCp <= -120;
                topTurningPoints.push(Object.freeze({
                    ply: m.ply,
                    moveNumber: mMoveNum,
                    color: side,
                    mover: side,
                    side,
                    san: labeledSan,
                    rawSan: m.san,
                    fen: m.fen,
                    beforeFen: m.beforeFen,
                    from: m.move?.from || '',
                    to: m.move?.to || '',
                    bestUci: m.bestUci || '',
                    punishmentSan: mNext?.san || mLoss?.captureSan || '',
                    punishmentFrom: mNext?.move?.from || '',
                    punishmentTo: mNext?.move?.to || mLoss?.square || '',
                    kind: isMissedWin ? 'missed_win' : 'player_blunder',
                    prevEvalCp: m.prevEvalCp,
                    evalCp: m.evalCp,
                    deltaCp: m.deltaCp,
                    wpLoss: m.wpLoss,
                    magnitude: m.deltaCp !== null ? Math.abs(m.deltaCp) : 200,
                    lostMaterial: mLoss,
                    summary: isWorst
                        ? worstSummary
                        : (mFork
                            ? `${timingLead}, ${m.san} on move ${mMoveNum} also allowed ${mFork.san}, forking your king and ${mFork.targetType}.`
                            : (mLoss
                                ? `${timingLead}, ${m.san} on move ${mMoveNum} also dropped ${formatBlunderLossPhrase(mLoss)}.`
                                : (isMissedWin
                                    ? `${timingLead}, ${m.san} on move ${mMoveNum} also let a strong edge slip.`
                                    : (alreadyBehindBefore
                                        ? `${timingLead}, ${m.san} on move ${mMoveNum} compounded the pressure.`
                                        : `${timingLead}, ${m.san} on move ${mMoveNum} also let ${oppSideName} back into the fight.`))))
                }));
            }
        } else {
            // Player made ZERO blunders (e.g. clean club game): highlight their highest-impact middlegame/endgame
            // turning point — NEVER pick routine opening moves (ply <= 10 with deltaCp < 120) or trivial/final-ply recaptures!
            const playerEntries = this.entries.filter(e => entryOwner(e) === side && e.san);
            const isRoutineOpening = e => e.ply <= 10 && (e.deltaCp === null || e.deltaCp < 120);
            const nonRoutine = playerEntries.filter(e => !isRoutineOpening(e));
            const basePool = nonRoutine.length ? nonRoutine : playerEntries;
            const nonRecapPool = basePool.filter(e => !isRoutineNeutralCapture(e));
            const candidatePool = nonRecapPool.length ? nonRecapPool : basePool;

            const isMajorBreakthrough = e => e.deltaCp !== null && e.deltaCp >= 150;
            const isBreakthrough = e => e.deltaCp !== null && e.deltaCp >= 120;
            const isSoundMove = e => e.deltaCp === null || e.deltaCp >= -60;
            const isProactivePieceTactic = e => isSoundMove(e) && !isRoutineNeutralCapture(e) && Boolean(
                (e.move && ((e.move.captured && e.move.piece !== 'p') || /[+#]$/.test(e.san || '')))
                || (!e.move && (/^[NBRQK]x/.test(e.san || '') || /[+#]$/.test(e.san || '')))
            );
            const isProactiveAnyTactic = e => isSoundMove(e) && !isRoutineNeutralCapture(e) && Boolean(
                (e.move && (e.move.captured || /[+#]$/.test(e.san || '')))
                || (!e.move && (/[x+#]/.test(e.san || '')))
            );
            const isFinalPlyRecap = e => e.ply === lastRecordedPly && isRoutineNeutralCapture(e);

            const bestEntry = [...candidatePool].sort((a, b) => {
                // 0. Never prefer a final-ply trivial recapture or routine neutral capture over any real move
                const aFinalRecap = isFinalPlyRecap(a) ? 1 : 0;
                const bFinalRecap = isFinalPlyRecap(b) ? 1 : 0;
                if(aFinalRecap !== bFinalRecap) return aFinalRecap - bFinalRecap;
                const aRoutineCap = isRoutineNeutralCapture(a) ? 1 : 0;
                const bRoutineCap = isRoutineNeutralCapture(b) ? 1 : 0;
                if(aRoutineCap !== bRoutineCap) return aRoutineCap - bRoutineCap;
                // 1. Genuine >= 150 cp material/tactical swing always wins first, then >= 120 cp breakthrough
                const aMaj = isMajorBreakthrough(a) ? 1 : 0;
                const bMaj = isMajorBreakthrough(b) ? 1 : 0;
                if(bMaj !== aMaj) return bMaj - aMaj;
                const aBrk = isBreakthrough(a) ? 1 : 0;
                const bBrk = isBreakthrough(b) ? 1 : 0;
                if(bBrk !== aBrk) return bBrk - aBrk;
                if(aBrk && bBrk) {
                    const diff = (b.deltaCp ?? -Infinity) - (a.deltaCp ?? -Infinity);
                    if(diff !== 0) return diff;
                }
                // 2. Prefer proactive non-recapture tactical captures/checks (e.g. Nxd5 / hxg6) over routine trades
                const aPieceTac = isProactivePieceTactic(a) ? 1 : 0;
                const bPieceTac = isProactivePieceTactic(b) ? 1 : 0;
                if(bPieceTac !== aPieceTac) return bPieceTac - aPieceTac;
                const aTac = isProactiveAnyTactic(a) ? 1 : 0;
                const bTac = isProactiveAnyTactic(b) ? 1 : 0;
                if(bTac !== aTac) return bTac - aTac;
                // 3. Among equals, prefer higher resulting evalCp, then higher deltaCp, then later ply
                const aEval = a.evalCp !== null ? a.evalCp : -Infinity;
                const bEval = b.evalCp !== null ? b.evalCp : -Infinity;
                if(bEval !== aEval) return bEval - aEval;
                const aPosDelta = a.deltaCp !== null ? a.deltaCp : -Infinity;
                const bPosDelta = b.deltaCp !== null ? b.deltaCp : -Infinity;
                if(bPosDelta !== aPosDelta) return bPosDelta - aPosDelta;
                return b.ply - a.ply;
            })[0] || null;

            selectedBestEntry = bestEntry;
            if(bestEntry) {
                const bestMoveNum = humanMoveNum(bestEntry.ply);
                const labeledSan = `Your move ${bestEntry.san} (move ${bestMoveNum})`;
                const bestStillLosing = bestEntry.evalCp !== null && bestEntry.evalCp <= -150;
                topTurningPoints.push(Object.freeze({
                    ply: bestEntry.ply,
                    moveNumber: bestMoveNum,
                    color: side,
                    mover: side,
                    side,
                    san: labeledSan,
                    rawSan: bestEntry.san,
                    fen: bestEntry.fen,
                    beforeFen: bestEntry.beforeFen,
                    from: bestEntry.move?.from || '',
                    to: bestEntry.move?.to || '',
                    kind: 'player_breakthrough',
                    prevEvalCp: bestEntry.prevEvalCp,
                    evalCp: bestEntry.evalCp,
                    deltaCp: bestEntry.deltaCp,
                    magnitude: bestEntry.deltaCp !== null ? Math.abs(bestEntry.deltaCp) : 100,
                    summary: bestStillLosing
                        ? `Key defensive moment: ${bestEntry.san} (move ${bestMoveNum}) fought back under heavy pressure.`
                        : `Key moment: your strongest turning point was ${bestEntry.san} (move ${bestMoveNum}).`
                }));
            }
        }

        // Also surface the sharpest opponent blunder (either punished cleanly by you, or a missed chance!)
        if(opponentBlunders.length > 0 && topTurningPoints.length < 3) {
            const topOpp = opponentBlunders[0];
            const tooClose = topTurningPoints.some(tp => Math.abs(tp.ply - topOpp.ply) <= 2);
            if(!tooClose) {
                topTurningPoints.push(topOpp);
            }
        }

        const rootCauses = this.findRootCauses(side, 12)
            .filter(rc => !biggestMistake || (Number.isInteger(rc.originPly) && rc.originPly <= biggestMistake.ply - 4));
        const primaryRootCause = rootCauses[0] || null;
        const trajectory = this.detectTrajectory(side);

        // Build concrete, POV-accurate, board-verified & eval-faithful turning-point detail & game-specific takeaway habit
        let turningPointContext = '';
        let bestOutpostInfo = null;
        if(selectedBestEntry) {
            const destSq = selectedBestEntry.move?.to || (selectedBestEntry.san.match(/([a-h][1-8])/)?.[1] || '');
            const destFile = destSq ? destSq[0] : '';
            const destRank = destSq ? destSq[1] : '';
            const isCenterDest = Boolean(destFile && 'cdef'.includes(destFile) && (destRank === '4' || destRank === '5'));
            const isFlankWing = destFile === 'a' || destFile === 'b'
                ? 'queenside flank'
                : (destFile === 'g' || destFile === 'h' ? 'kingside flank' : '');
            const wingZone = isCenterDest
                ? 'in the center'
                : (isFlankWing ? `on the ${isFlankWing}` : ('abc'.includes(destFile) ? 'on the queenside' : ('fgh'.includes(destFile) ? 'on the kingside' : '')));
            const evalLosing = selectedBestEntry.evalCp !== null && selectedBestEntry.evalCp <= -150;
            const kickedEnemy = findKickedEnemyPiece(selectedBestEntry);
            bestOutpostInfo = inspectCentralOutpost(selectedBestEntry, side);
            const oppKingSq = opponentColor === 'w' ? selectedBestEntry.beforeInfo?.whiteKing : selectedBestEntry.beforeInfo?.blackKing;
            const oppCastled = opponentColor === 'w' ? Boolean(selectedBestEntry.beforeInfo?.whiteCastled) : Boolean(selectedBestEntry.beforeInfo?.blackCastled);
            const ownKingSq = side === 'w' ? selectedBestEntry.boardInfo?.whiteKing : selectedBestEntry.boardInfo?.blackKing;
            const rookOnOpenFile = selectedBestEntry.move?.piece === 'r'
                && !selectedBestEntry.move?.captured
                && selectedBestEntry.boardInfo
                && !selectedBestEntry.boardInfo.pieces.some(p => p.color === side && p.type === 'p' && p.square[0] === destFile);

            if(evalLosing) {
                turningPointContext = `Your move ${selectedBestEntry.san} put up tough resistance while under heavy pressure against ${oppSideName}.`;
            } else if(isRoutineNeutralCapture(selectedBestEntry)) {
                turningPointContext = `Your exchange ${selectedBestEntry.san} kept the position balanced against ${oppSideName}.`;
            } else if(trajectory.theme === 'kingside_pawn_storm') {
                turningPointContext = `Your kingside pawn storm with ${selectedBestEntry.san} pried open attacking lines against ${oppSideName}'s castled king.`;
            } else if(selectedBestEntry.move?.captured && selectedBestEntry.move.piece === 'p') {
                if(oppCastled && oppKingSq && isKingShieldFile(destFile, oppKingSq) && 'gh'.includes(destFile)) {
                    turningPointContext = `Your kingside flank capture ${selectedBestEntry.san} pried open attacking lines toward ${oppSideName}'s castled king.`;
                } else if(oppCastled && oppKingSq && isKingShieldFile(destFile, oppKingSq) && isCenterDest) {
                    turningPointContext = `Your central strike ${selectedBestEntry.san} released the pawn tension and opened active lines toward ${oppSideName}'s kingside.`;
                } else if(isCenterDest) {
                    turningPointContext = `Your central strike ${selectedBestEntry.san} broke the pawn tension in the center and opened fresh lines for your pieces against ${oppSideName}.`;
                } else if(isFlankWing) {
                    turningPointContext = `Your ${isFlankWing} pawn capture ${selectedBestEntry.san} opened attacking lines ${wingZone} against ${oppSideName}'s structure.`;
                } else {
                    turningPointContext = `Your tactical pawn capture ${selectedBestEntry.san} reshaped the structure${wingZone ? ` ${wingZone}` : ''} and opened lines against ${oppSideName}.`;
                }
            } else if(selectedBestEntry.move?.captured) {
                if(isCenterDest) {
                    turningPointContext = `Your proactive capture ${selectedBestEntry.san} seized central control and kept the initiative against ${oppSideName}.`;
                } else if(oppCastled && oppKingSq && destSq && chebyshev(destSq, oppKingSq) <= 2) {
                    turningPointContext = `Your proactive capture ${selectedBestEntry.san} chipped away at the defenders around ${oppSideName}'s king.`;
                } else {
                    turningPointContext = `Your proactive capture ${selectedBestEntry.san} seized the initiative${wingZone ? ` ${wingZone}` : ''} against ${oppSideName}'s position.`;
                }
            } else if(/[+#]$/.test(selectedBestEntry.san || '')) {
                turningPointContext = `Your forcing check ${selectedBestEntry.san} kept ${oppSideName} on the back foot.`;
            } else if(kickedEnemy) {
                const nearOwnKing = Boolean(ownKingSq && chebyshev(kickedEnemy.square, ownKingSq) <= 3);
                turningPointContext = nearOwnKing
                    ? `Pushing ${selectedBestEntry.san} drove ${oppSideName}'s ${kickedEnemy.name} away from your king zone and kept your shelter secure.`
                    : `Pushing ${selectedBestEntry.san} drove back ${oppSideName}'s ${kickedEnemy.name} on ${kickedEnemy.square} and claimed breathing room for your pieces.`;
            } else if(bestOutpostInfo?.isTrueOutpost) {
                turningPointContext = `Planting your ${bestOutpostInfo.pieceName} on the ${bestOutpostInfo.destSq} outpost anchored your central control and put steady pressure on ${oppSideName}.`;
            } else if(bestOutpostInfo && (bestOutpostInfo.pawnSupported || bestOutpostInfo.isCenterSquare)) {
                turningPointContext = `Centralizing your ${bestOutpostInfo.pieceName} with ${selectedBestEntry.san} claimed a strong central perch on ${bestOutpostInfo.destSq} against ${oppSideName}.`;
            } else if(rookOnOpenFile) {
                turningPointContext = `${selectedBestEntry.san} swung your rook onto the open ${destFile}-file against ${oppSideName}.`;
            } else if(selectedBestEntry.move && /[kq]/.test(selectedBestEntry.move.flags)) {
                turningPointContext = `Castling with ${selectedBestEntry.san} tucked your king away safely and connected your rooks against ${oppSideName}.`;
            } else if(selectedBestEntry.move?.piece === 'p' && (isCentralPawnBreakEntry(selectedBestEntry) || CENTER_SQUARES.has(destSq))) {
                turningPointContext = `Pushing ${selectedBestEntry.san} staked out central space and opened lines for your pieces against ${oppSideName}.`;
            } else if(selectedBestEntry.move?.piece === 'p' && 'abc'.includes(destFile)) {
                turningPointContext = `Pushing ${selectedBestEntry.san} claimed queenside space and tightened your pawn structure against ${oppSideName}.`;
            } else if(selectedBestEntry.phase === 'endgame' && selectedBestEntry.move?.piece === 'k') {
                turningPointContext = `Marching your king up with ${selectedBestEntry.san} turned it into an active endgame fighter against ${oppSideName}.`;
            } else {
                const pieceName = selectedBestEntry.move ? (PIECE_NAMES[selectedBestEntry.move.piece] || 'piece') : 'piece';
                const homeRank = side === 'w' ? '1' : '8';
                const isPawnMove = selectedBestEntry.move?.piece === 'p';
                const fromHomeRank = Boolean(selectedBestEntry.move?.from?.[1] === homeRank && (selectedBestEntry.move.piece === 'n' || selectedBestEntry.move.piece === 'b'));
                turningPointContext = destSq
                    ? `${selectedBestEntry.san} ${isPawnMove ? 'pushed' : (fromHomeRank ? 'developed' : 'repositioned')} your ${pieceName} to ${destSq}${wingZone ? ` ${wingZone}` : ''} against ${oppSideName}.`
                    : `Your move ${selectedBestEntry.san} improved your position against ${oppSideName}.`;
            }
        }

        let takeawayHabit;
        const cleanDominantWin = gameStatus === 'win' && playerMistakes.length === 0;
        if(primaryRootCause?.causeId === 'king_shield_weakened' && !cleanDominantWin) {
            takeawayHabit = 'Keep the pawns in front of your king intact, since once they move, open lines around your king are hard to close.';
        } else if(primaryRootCause?.causeId === 'color_complex_holes' && !cleanDominantWin) {
            takeawayHabit = 'Check the squares around your fianchettoed king before trading off your fianchetto bishop, since giving it up leaves lasting weak squares.';
        } else if(primaryRootCause?.causeId === 'skipped_castling' && !cleanDominantWin) {
            takeawayHabit = 'Castle early before opening the center, since an uncastled king becomes a target once central files open.';
        } else if(primaryRootCause?.causeId === 'repeated_piece_dev_lag' || primaryRootCause?.causeId === 'early_queen_exposure') {
            takeawayHabit = 'Develop your knights and bishops before moving one piece or your queen twice, because an early lead in development fuels every attack.';
        } else if(topTurningPoints.some(tp => tp.kind === 'missed_win')) {
            takeawayHabit = 'When you are ahead, pause for one beat to scan their forcing replies before committing, so converting stays smooth.';
        } else if(topTurningPoints.some(tp => tp.kind === 'player_blunder')) {
            takeawayHabit = `Before letting go of a move, scan what ${oppSideName} can capture and confirm your undefended pieces stay covered after the reply.`;
        } else if(trajectory.theme === 'aimless_shuffling') {
            takeawayHabit = 'When nothing looks forcing, pick your quietest piece and give it a clearer square once you check their threat.';
        } else if(this.phase === 'endgame') {
            takeawayHabit = 'Once queens come off, march your king toward the center right away, since in the endgame an active king is a real fighting piece.';
        } else if(trajectory.theme === 'kingside_pawn_storm') {
            takeawayHabit = `When launching a flank pawn storm against ${oppSideName}'s castled king, back up the opened files with your rooks and keep one eye on counterplay on the other wing.`;
        } else if(trajectory.theme === 'queenside_expansion') {
            takeawayHabit = `When expanding on the queenside, back up your pawn pushes with active pieces once the lines open against ${oppSideName}.`;
        } else if(trajectory.theme === 'central_break_push') {
            takeawayHabit = `Pair central pawn breaks with active piece coordination once the middle opens against ${oppSideName}.`;
        } else if(trajectory.theme === 'aggressive_king_hunt' && !(gameStatus === 'win' && /#$/.test(this.entries[plyCount - 1]?.san || ''))) {
            takeawayHabit = `When pressing an attack on ${oppSideName}'s king, bring one more piece into the fight because lone attackers rarely break through.`;
        } else if(selectedBestEntry?.move?.captured) {
            takeawayHabit = `Keep looking for proactive tactical captures like ${selectedBestEntry.san} once your pieces are ready to seize the initiative against ${oppSideName}.`;
        } else if(isCentralPawnBreakEntry(selectedBestEntry)) {
            takeawayHabit = `Look for timely central pawn breaks like ${selectedBestEntry.san} once your pieces are coordinated to follow through.`;
        } else if(isTempoKickingPawnMove(selectedBestEntry)) {
            takeawayHabit = `Keep spotting timely tempo pushes like ${selectedBestEntry.san}, since kicking back ${oppSideName}'s pieces after they step forward keeps your position solid.`;
        } else if(bestOutpostInfo && (bestOutpostInfo.isTrueOutpost || bestOutpostInfo.pawnSupported || bestOutpostInfo.isCenterSquare)) {
            takeawayHabit = `Keep hunting for strong central squares like ${selectedBestEntry.san}, because an anchored piece puts lasting pressure on ${oppSideName}.`;
        } else if(selectedBestEntry?.move?.piece === 'p') {
            takeawayHabit = `Keep playing purposeful pawn moves like ${selectedBestEntry.san}, because every pawn push should either claim space or shield your king.`;
        } else if(selectedBestEntry) {
            takeawayHabit = `Keep activating your pieces early, because steady coordination stays ahead of ${oppSideName}'s counterplay.`;
        } else {
            takeawayHabit = `After each of ${oppSideName}'s moves, check their immediate threat first, then give your quietest piece a better square.`;
        }

        const tpText = topTurningPoints.length
            ? topTurningPoints.map(tp => tp.summary).join(' ')
            : 'The game stayed balanced without a single decisive blunder.';
        const contextText = turningPointContext ? ` ${turningPointContext}` : '';
        const rootText = primaryRootCause ? ` ${primaryRootCause.summary}` : '';

        const reviewSlides = buildGameReviewSlidesFromArc({
            entries: this.entries,
            turningPoints: topTurningPoints,
            statusLead,
            gameStatus,
            isFinished,
            openingName,
            playerBlunderCount: playerMistakes.length,
            castledMove,
            queensOffMove,
            turningPointContext,
            primaryRootCause,
            takeawayHabit,
            selectedBestEntry,
            oppSideName
        });

        return Object.freeze({
            tooEarly: false,
            plyCount,
            openingName,
            playerColor: side,
            opponentColor,
            opponentSideName: oppSideName,
            result: gameStatus,
            isFinished,
            throughMove,
            statusLead,
            turningPoints: Object.freeze(topTurningPoints),
            turningPoint: topTurningPoints[0] || null,
            turningPointContext,
            biggestMistake,
            opponentBlunders: Object.freeze(opponentBlunders),
            playerBlunderCount: playerMistakes.length,
            castledMove,
            queensOffMove,
            rootCause: primaryRootCause,
            takeawayHabit,
            reviewSlides: Object.freeze(reviewSlides),
            retrievalPrompt: isFinished
                ? 'What is the one habit from this game you want to bring into the next one?'
                : 'What is the one habit you want to keep in mind for the rest of this game?',
            summary: `${statusLead}: ${tpText}${contextText}${rootText} Next game habit: ${takeawayHabit}`
        });
    }

    snapshot() {
        const trajectory = this.detectTrajectory(this.playerColor);
        const rootCauses = this.findRootCauses(this.playerColor);
        const narrativeSummary = rootCauses[0]?.summary
            || this.lastPhaseTransition?.summary
            || (trajectory.theme !== 'early_setup' && trajectory.theme !== 'quiet_maneuvering' ? trajectory.evidence : '');

        return Object.freeze({
            plyCount: this.entries.length,
            phase: this.phase,
            phaseTransition: this.lastPhaseTransition,
            transitions: Object.freeze([...this.transitions]),
            trajectory,
            rootCauses: Object.freeze(rootCauses),
            turningPoints: Object.freeze([...this.turningPoints]),
            momentum: this.computeMomentum(),
            narrativeSummary
        });
    }
}

export function analyzeGameArc(historyEntries = [], { playerColor = 'w', result = null } = {}) {
    const tracker = new GameArcTracker({ playerColor });
    if(Array.isArray(historyEntries)) {
        if(historyEntries.length >= 2 && typeof historyEntries[0] === 'string') {
            for(let i = 0; i < historyEntries.length - 1; i++) {
                if(typeof historyEntries[i] === 'string' && typeof historyEntries[i + 1] === 'string') {
                    tracker.recordPly({ beforeFen: historyEntries[i], fen: historyEntries[i + 1] });
                }
            }
        } else {
            for(const entry of historyEntries) {
                if(entry && typeof entry === 'object') tracker.recordPly(entry);
            }
        }
    }
    const snap = tracker.snapshot();
    return Object.freeze({
        ...snap,
        debrief: tracker.buildGameDebrief(playerColor, { result })
    });
}

function resolveBestAlternativeSan(beforeFen, bestUci) {
    if(!beforeFen || !bestUci || bestUci.length < 4) return null;
    const b = safeChess(beforeFen);
    if(!b) return null;
    const from = bestUci.slice(0, 2);
    const to = bestUci.slice(2, 4);
    const promotion = bestUci.length >= 5 ? bestUci[4] : undefined;
    try {
        const mv = b.move({ from, to, promotion });
        return mv ? { san: mv.san, from: mv.from, to: mv.to } : null;
    } catch {
        return null;
    }
}

function detectOpeningNameFromEntries(entries = []) {
    if(!Array.isArray(entries) || !entries.length) return '';
    const maxIdx = Math.min(entries.length - 1, 13);
    for(let i = maxIdx; i >= 1; i--) {
        const fen = entries[i]?.fen;
        if(!fen) continue;
        try {
            const hit = lookupOpeningAtlas(fen);
            const rawName = String(hit?.plan?.name || hit?.name || '').trim();
            if(rawName) {
                return rawName.replace(/^[A-E]\d{2}\s+/, '').trim();
            }
        } catch {}
    }
    return '';
}

function detectOpponentBlunders(entries = [], side = 'w', entryByPly = new Map(), oppSideName = 'your opponent') {
    const opp = otherColor(side);
    const out = [];
    for(const e of entries) {
        if((e.mover || e.side || e.color) !== opp || !e.fen || !e.san) continue;
        const nextE = entryByPly.get(e.ply + 1) || null;
        const loss = describeBlunderLoss(e, opp, nextE);
        const allowedMate = Boolean(nextE && (nextE.mover || nextE.side || nextE.color) === side && /#$/.test(nextE.san || ''));
        const wpGain = (e.winProbBefore !== null && e.winProbAfter !== null)
            ? Math.max(0, e.winProbAfter - e.winProbBefore)
            : 0;
        if(!loss && !allowedMate && wpGain < 18) continue;
        if(loss && loss.netLoss < 2 && !allowedMate && wpGain < 18) continue;

        const moveNum = humanMoveNum(e.ply);
        const didPunishCapture = Boolean(
            loss && nextE && (nextE.mover || nextE.side || nextE.color) === side
            && nextE.move?.captured && nextE.move?.to === loss.square
        );
        const punished = allowedMate || didPunishCapture;
        const captureInfo = (!punished && loss?.captureSan && e.fen) ? (() => {
            const b = safeChess(e.fen);
            try { return b?.move(loss.captureSan) || null; } catch { return null; }
        })() : null;

        const victimName = loss ? (PIECE_NAMES[loss.type] || 'piece') : 'piece';
        let summary;
        if(allowedMate) {
            summary = `${oppSideName} slipped with ${e.san} on move ${moveNum}, and you finished cleanly with ${nextE.san}.`;
        } else if(punished && loss) {
            summary = `${oppSideName} blundered with ${e.san} on move ${moveNum}, leaving their ${victimName} on ${loss.square} open, and you punished it with ${nextE.san}.`;
        } else if(loss && captureInfo) {
            summary = `Missed chance on move ${moveNum}: ${oppSideName}'s ${e.san} left their ${victimName} on ${loss.square} hanging, where ${captureInfo.san} won material.`;
        } else if(loss) {
            summary = `Missed chance on move ${moveNum}: ${oppSideName}'s ${e.san} left their ${victimName} on ${loss.square} vulnerable.`;
        } else {
            summary = `${oppSideName} slipped with ${e.san} on move ${moveNum}, opening a big chance for you.`;
        }

        out.push(Object.freeze({
            ply: e.ply,
            moveNumber: moveNum,
            color: opp,
            mover: opp,
            side: opp,
            san: `${oppSideName}'s ${e.san} (move ${moveNum})`,
            rawSan: e.san,
            fen: e.fen,
            beforeFen: e.beforeFen,
            from: e.move?.from || '',
            to: e.move?.to || '',
            bestUci: captureInfo ? `${captureInfo.from}${captureInfo.to}` : '',
            punishmentSan: punished ? (nextE?.san || '') : (captureInfo?.san || ''),
            punishmentFrom: punished ? (nextE?.move?.from || '') : (captureInfo?.from || ''),
            punishmentTo: punished ? (nextE?.move?.to || '') : (captureInfo?.to || ''),
            kind: punished ? 'opp_blunder_punished' : 'missed_chance',
            magnitude: allowedMate ? 1000 : ((loss?.netLoss || 2) * 100 + Math.round(wpGain * 5)),
            summary
        }));
    }
    return out.sort((a, b) => b.magnitude - a.magnitude || a.ply - b.ply);
}

function buildGameReviewSlidesFromArc({
    entries = [],
    turningPoints = [],
    statusLead = '',
    gameStatus = 'ongoing',
    isFinished = false,
    openingName = '',
    playerBlunderCount = 0,
    castledMove = null,
    queensOffMove = null,
    turningPointContext = '',
    primaryRootCause = null,
    takeawayHabit = '',
    selectedBestEntry = null,
    oppSideName = 'your opponent'
} = {}) {
    if(!Array.isArray(entries) || entries.length < 2) return [];
    const rawSteps = [];
    const lastEntry = entries[entries.length - 1];
    const lastBoard = lastEntry?.fen ? safeChess(lastEntry.fen) : null;
    const endedByMate = Boolean(lastBoard?.in_checkmate());
    const openingClause = openingName ? ` in the ${openingName}` : '';

    const resultOpener = isFinished
        ? (gameStatus === 'win'
            ? (endedByMate ? `Strong checkmate win${openingClause}.` : `Nice win${openingClause}.`)
            : gameStatus === 'loss'
                ? (endedByMate ? `Tough checkmate loss${openingClause}.` : `Tough loss${openingClause}.`)
                : (lastEntry?.evalCp != null && Math.abs(lastEntry.evalCp) >= 180
                    ? `Draw by repetition${openingClause}.`
                    : `Even draw${openingClause}.`))
        : `${statusLead}.`;

    // Order review moments chronologically without mutating `debrief.turningPoints`!
    const chronologicalMoments = turningPoints
        .filter(tp => (tp.fen || tp.beforeFen) && safeChess(tp.fen || tp.beforeFen))
        .map(tp => ({
            kind: 'turning_point',
            ply: Number.isFinite(tp.ply) ? tp.ply : (Number(tp.moveNumber || 0) * 2),
            tp
        }))
        .sort((a, b) => a.ply - b.ply);

    // Prepend a strong early highlight when it occurred well before the first mistake
    const firstTpPly = chronologicalMoments[0]?.ply ?? Infinity;
    const bestPly = Number.isFinite(selectedBestEntry?.ply)
        ? selectedBestEntry.ply
        : (Number(selectedBestEntry?.moveNumber || 0) * 2);
    const bestDelta = Number(selectedBestEntry?.deltaCp || 0);
    if(selectedBestEntry?.fen && safeChess(selectedBestEntry.fen) && bestDelta >= 110 && bestPly + 4 <= firstTpPly && chronologicalMoments.length > 0) {
        chronologicalMoments.unshift({
            kind: 'best_moment',
            ply: bestPly,
            entry: selectedBestEntry
        });
    }

    let prevPly = null;
    let prevKind = null;
    for(let i = 0; i < chronologicalMoments.length; i++) {
        const item = chronologicalMoments[i];
        const arrows = [];
        const relations = [];
        const moves = [];
        const squares = [];

        if(item.kind === 'best_moment') {
            const be = item.entry;
            const bf = be.move?.from || '';
            const bt = be.move?.to || '';
            if(bf && bt) {
                arrows.push({ from: bf, to: bt, role: 'move', color: '#69db7c' });
                moves.push([bf, bt]);
                squares.push(bt);
            }
            const contextLine = turningPointContext
                || `Move ${be.moveNumber} (${be.san}) gave you strong play against ${oppSideName}.`;
            const spokenText = i === 0
                ? `${resultOpener} Earlier on move ${be.moveNumber}, ${contextLine.charAt(0).toLowerCase()}${contextLine.slice(1)}`
                : contextLine;
            rawSteps.push({
                title: 'Game Review',
                fen: be.fen,
                beforeFen: be.beforeFen || be.fen,
                moveSan: `Move ${be.moveNumber} ${be.san || ''}`.trim(),
                highlightFrom: bf || undefined,
                highlightTo: bt || undefined,
                arrows,
                squares: squares.slice(0, 3),
                moves,
                relations,
                spokenText: spokenText.replace(/\s{2,}/g, ' ').trim()
            });
            prevPly = item.ply;
            prevKind = 'best_moment';
            continue;
        }

        const tp = item.tp;
        const slideFen = tp.fen || tp.beforeFen;
        const bestAlt = (tp.bestUci && tp.beforeFen && tp.bestUci !== tp.uci)
            ? resolveBestAlternativeSan(tp.beforeFen, tp.bestUci)
            : null;

        const isPositivePlayerArrow = tp.kind === 'opp_blunder_punished' || tp.kind === 'missed_chance' || tp.kind === 'player_breakthrough';
        if(tp.punishmentFrom && tp.punishmentTo && tp.fen) {
            const b = safeChess(tp.fen);
            if(b?.get(tp.punishmentFrom)) {
                const arrowColor = isPositivePlayerArrow ? '#69db7c' : '#ff6b6b';
                const arrowRole = isPositivePlayerArrow ? 'move' : 'threat';
                arrows.push({ from: tp.punishmentFrom, to: tp.punishmentTo, role: arrowRole, color: arrowColor });
                if(isPositivePlayerArrow) moves.push([tp.punishmentFrom, tp.punishmentTo]);
                else relations.push(Object.assign([tp.punishmentFrom, tp.punishmentTo], { color: arrowColor }));
                squares.push(tp.punishmentTo);
            }
        } else if(bestAlt && !tp.fen) {
            arrows.push({ from: bestAlt.from, to: bestAlt.to, role: 'move', color: '#69db7c' });
            moves.push([bestAlt.from, bestAlt.to]);
            squares.push(bestAlt.to);
        }
        if(tp.to && !squares.includes(tp.to)) squares.push(tp.to);

        const cleanSummaryRaw = String(tp.summary || '')
            .replace(/^(?:Earlier|Later|Next|After that),\s+/i, '')
            .trim();
        // Assign "also" strictly AFTER chronological ordering so Slide 1 never reads "... on move 7 also dropped..."!
        const cleanSummary = i === 0
            ? cleanSummaryRaw.replace(/\balso\s+(?=(?:dropped|allowed|let|handed|missed|walked|compounded)\b)/i, '')
            : cleanSummaryRaw;
        const isLeadingSan = /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?)(?:\s|$|[.,:;!?])/.test(cleanSummary);
        const lowerStart = cleanSummary.length > 1 && /^[A-Z][a-z]/.test(cleanSummary)
            && !isLeadingSan
            && !/^(?:Black|White|After|Playing)\b/.test(cleanSummary)
            ? `${cleanSummary.charAt(0).toLowerCase()}${cleanSummary.slice(1)}`
            : cleanSummary;

        const altTail = (bestAlt && bestAlt.san !== tp.rawSan && !cleanSummary.includes(bestAlt.san))
            ? (/#$/.test(bestAlt.san)
                ? ` Playing ${bestAlt.san} instead delivered immediate checkmate.`
                : (tp.kind === 'missed_win'
                    ? ` Playing ${bestAlt.san} instead kept strong pressure on ${oppSideName}.`
                    : ` Playing ${bestAlt.san} instead kept the position safer.`))
            : '';

        const mentionsMoveNum = new RegExp(`\\bmove\\s+${tp.moveNumber}\\b`, 'i').test(cleanSummary);
        let spokenText;
        if(i === 0) {
            const leadWord = tp.kind === 'missed_win' || tp.kind === 'missed_chance'
                ? 'Here is where a big chance slipped past.'
                : tp.kind === 'opp_blunder_punished'
                    ? 'Here is where you seized the game.'
                    : tp.kind === 'player_breakthrough'
                        ? (playerBlunderCount === 0 && gameStatus !== 'loss' && (lastEntry?.evalCp == null || lastEntry.evalCp > -180)
                            ? 'You played cleanly with no major blunders.'
                            : '')
                        : 'Here is the first swing.';
            spokenText = `${resultOpener}${leadWord ? ` ${leadWord}` : ''} ${cleanSummary}${altTail}`.trim();
        } else if(prevKind === 'best_moment') {
            spokenText = mentionsMoveNum
                ? `From there, momentum shifted: ${lowerStart}${altTail}`.trim()
                : `From there, momentum shifted on move ${tp.moveNumber}: ${lowerStart}${altTail}`.trim();
        } else {
            const plyGap = prevPly !== null ? Math.max(0, item.ply - prevPly) : 99;
            const bridge = i >= 2
                ? (mentionsMoveNum ? 'Further along, ' : `Further along on move ${tp.moveNumber}, `)
                : (plyGap <= 4
                    ? (mentionsMoveNum ? 'Soon after, ' : `Soon after on move ${tp.moveNumber}, `)
                    : (mentionsMoveNum ? 'Later, ' : `Later on move ${tp.moveNumber}, `));
            spokenText = `${bridge}${lowerStart}${altTail}`.trim();
        }

        // Attach turningPointContext once if no best_moment slide already used it (and skip if it repeats the same SAN already on Slide 0)
        const usedBestSlide = chronologicalMoments.some(m => m.kind === 'best_moment');
        const ctxRepeatsMove = Boolean(tp.rawSan && turningPointContext.includes(tp.rawSan));
        if(!usedBestSlide && i === 0 && turningPointContext && !spokenText.includes(turningPointContext) && !ctxRepeatsMove) {
            spokenText = `${spokenText} ${turningPointContext}`.trim();
        }

        rawSteps.push({
            title: 'Game Review',
            fen: slideFen,
            beforeFen: tp.beforeFen || slideFen,
            moveSan: `Move ${tp.moveNumber} ${tp.rawSan || ''}`.trim(),
            highlightFrom: tp.from || undefined,
            highlightTo: tp.to || undefined,
            arrows,
            squares: squares.slice(0, 3),
            moves,
            relations,
            spokenText: spokenText.replace(/\s{2,}/g, ' ').trim()
        });
        prevPly = item.ply;
        prevKind = 'turning_point';
    }

    if(lastEntry?.fen && safeChess(lastEntry.fen)) {
        const rootNote = primaryRootCause?.summary ? `${primaryRootCause.summary} ` : '';
        const wrapLead = rawSteps.length > 0 && isFinished
            ? (gameStatus === 'win'
                ? (endedByMate ? '' : 'That carried through to the finish. ')
                : gameStatus === 'loss'
                    ? `By the final position, ${oppSideName} closed it out. `
                    : (lastEntry?.evalCp != null && lastEntry.evalCp >= 180
                        ? 'Repetition ended the game before the extra advantage could convert. '
                        : (lastEntry?.evalCp != null && lastEntry.evalCp <= -180
                            ? 'You salvaged the draw from a tough spot. '
                            : 'Both sides held things level to the end. ')))
            : '';
        const finalSpoken = `${wrapLead}${rootNote}For next time: ${takeawayHabit}`.replace(/\s{2,}/g, ' ').trim();
        const sameAsLastSlide = rawSteps.length > 0 && rawSteps[rawSteps.length - 1].fen === lastEntry.fen;
        if(!sameAsLastSlide || rawSteps.length === 0) {
            const lFrom = lastEntry.move?.from || '';
            const lTo = lastEntry.move?.to || '';
            rawSteps.push({
                title: 'Game Review',
                fen: lastEntry.fen,
                beforeFen: lastEntry.beforeFen || lastEntry.fen,
                moveSan: lastEntry.san ? `Move ${lastEntry.moveNumber} ${lastEntry.san}` : 'Final position',
                highlightFrom: lFrom || undefined,
                highlightTo: lTo || undefined,
                arrows: [],
                squares: lTo ? [lTo] : [],
                moves: [],
                relations: [],
                spokenText: rawSteps.length === 0 ? `${resultOpener} ${finalSpoken}` : finalSpoken
            });
        } else if(rawSteps.length === 1) {
            // Merge takeaway cleanly if the turning point WAS the final ply, or add the pre-blunder board as Slide 1!
            const tp0 = chronologicalMoments[0]?.tp || turningPoints[0];
            if(tp0?.beforeFen && safeChess(tp0.beforeFen) && tp0.beforeFen !== lastEntry.fen) {
                rawSteps.unshift({
                    title: 'Game Review',
                    fen: tp0.beforeFen,
                    beforeFen: tp0.beforeFen,
                    moveSan: `Before move ${tp0.moveNumber}`,
                    arrows: tp0.from && tp0.to ? [{ from: tp0.from, to: tp0.to, role: 'threat', color: '#ffa94d' }] : [],
                    squares: tp0.from ? [tp0.from] : [],
                    moves: [],
                    relations: tp0.from && tp0.to ? [Object.assign([tp0.from, tp0.to], { color: '#ffa94d' })] : [],
                    spokenText: `${resultOpener} Here is the board right before move ${tp0.moveNumber}.`
                });
                rawSteps[1].spokenText = `${tp0.summary} ${finalSpoken}`.trim();
            }
        }
    }

    const total = rawSteps.length;
    return rawSteps.map((s, idx) => Object.freeze({
        id: `game-review-${idx}`,
        index: idx,
        total,
        conceptId: 'game_review',
        title: s.title,
        category: 'review',
        isDemo: true,
        badgeText: 'Game Review',
        fen: s.fen,
        beforeFen: s.beforeFen,
        moveSan: s.moveSan,
        moveUci: null,
        highlightFrom: s.highlightFrom,
        highlightTo: s.highlightTo,
        arrows: s.arrows,
        squares: s.squares,
        references: {
            squares: s.squares,
            arrows: s.arrows,
            moves: s.moves,
            plans: [],
            relations: s.relations,
            regions: [],
            frames: []
        },
        spokenText: s.spokenText,
        verified: true,
        holdUntilSpeechEnd: true
    }));
}

/**
 * Parses an inline PGN move list (e.g. "1. e4 e5 2. Nf3 Nf6 ... 33. Kh5 Rxh3#") into verified `{ beforeFen, fen, san, uci, color }` entries.
 */
export function extractInlinePgnEntries(text = '') {
    const raw = String(text || '');
    if(!/\b1\.\s*[a-hKQRBNO]/.test(raw) || !/\b2\.\s*[a-hKQRBNO]/.test(raw)) return null;
    const cleaned = raw
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/\b(?:1-0|0-1|1\/2-1\/2|\*)\b/g, ' ');
    const tokens = cleaned.match(/\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)\b/g) || [];
    if(tokens.length < 4) return null;

    const sim = new Chess();
    const entries = [];
    for(const tok of tokens) {
        const beforeFen = sim.fen();
        let mv = null;
        try { mv = sim.move(tok); } catch { mv = null; }
        if(!mv) {
            if(entries.length >= 6) break;
            return null;
        }
        entries.push({
            beforeFen,
            fen: sim.fen(),
            san: mv.san,
            uci: `${mv.from}${mv.to}${mv.promotion || ''}`,
            color: mv.color
        });
    }
    return entries.length >= 4 ? { entries, finalFen: sim.fen() } : null;
}
