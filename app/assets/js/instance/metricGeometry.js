import BoardAnalyzer from '../BoardAnalyzer.js';

const analysisCache = new Map();
export const metricKeys = ['renderSquarePlayer', 'renderSquareEnemy', 'renderSquareContested', 'renderSquareSafe',
    'renderSquareAsDots', 'renderPiecePlayerCapture', 'renderPieceEnemyCapture', 'renderPieceLongRange',
    'renderPieceLongRangeStraight', 'renderKnightVision', 'renderVisionSide', 'renderOnExternalSite',
    'enableEveryPieceEvals'];

function getAnalysis(fen, config) {
    if(config.debug) {
        const analyzer = new BoardAnalyzer(fen, config);
        return { analyzer, result: analyzer.analyze() };
    }
    const key = JSON.stringify([fen, config.orientation, config.chessVariant, config.useChess960, config.analyzeCaptures]);
    if(analysisCache.has(key)) {
        const entry = analysisCache.get(key);
        analysisCache.delete(key);
        analysisCache.set(key, entry);
        return entry;
    }
    const analyzer = new BoardAnalyzer(fen, config);
    const entry = { analyzer, result: analyzer.analyze() };
    analysisCache.set(key, entry);
    if(analysisCache.size > 32) analysisCache.delete(analysisCache.keys().next().value);
    return entry;
}

export function createMetricShapes({ fen, playerColor = 'w', variant = 'chess', useChess960 = false,
    settings = {}, squareSize = 100, debug = false }) {
    const renderSquarePlayer = settings.renderSquarePlayer, renderSquareEnemy = settings.renderSquareEnemy;
    const renderSquareContested = settings.renderSquareContested, renderSquareSafe = settings.renderSquareSafe;
    const renderSquareAsDots = settings.renderSquareAsDots;
    const renderPiecePlayerCapture = settings.renderPiecePlayerCapture, renderPieceEnemyCapture = settings.renderPieceEnemyCapture;
    const renderPieceLongRange = settings.renderPieceLongRange, renderPieceLongRangeStraight = settings.renderPieceLongRangeStraight;
    const renderKnightVision = settings.renderKnightVision;
    const renderVisionSide = settings.renderVisionSide || 'both';
    const showOwnVision = renderVisionSide !== 'enemy';
    const showEnemyVision = renderVisionSide !== 'own';
    const onlyRenderSquarePlayer = renderSquarePlayer && !(renderSquareEnemy || renderSquareContested);
    const onlyRenderSquareEnemy = renderSquareEnemy && !(renderSquarePlayer || renderSquareContested);
    const addedMetrics = [];
    const hasAttackMetrics = renderSquarePlayer || renderSquareEnemy || renderSquareContested
        || renderSquareSafe || renderPiecePlayerCapture || renderPieceEnemyCapture
        || renderPieceLongRange || renderPieceLongRangeStraight || renderKnightVision;
    const analysis = hasAttackMetrics ? getAnalysis(fen, {
        orientation: playerColor, chessVariant: variant, useChess960,
        analyzeCaptures: Boolean(renderPiecePlayerCapture || renderPieceEnemyCapture), debug
    }) : null;
    const BoardAnal = analysis?.analyzer;

    function fillSquare(pos, style, dotStyle = '') {
        if(renderSquareAsDots) {
            // Use the existing text protocol so external boards need no userscript update.
            addText(BoardAnal.indexToFen(pos), 1.3, '●',
                `${style} opacity: 0.9; font-family: Arial, sans-serif; stroke: rgb(0 0 0 / 65%); stroke-width: 0.06em; paint-order: stroke; ${dotStyle}`,
                [0, 0]);
            return;
        }
        addedMetrics.push({
            shapeType: 'rectangle', shapeSquare: BoardAnal.indexToFen(pos), shapeConfig: { style }
        });
    }

    function addText(squareFen, size, text, style, position) {
        const pixelArt = { '\u{1f4a7}': 'drop', '\u{1fa78}': 'blood', '\u{1f525}': 'fire' }[text];
        const shape = {
            shapeType: 'text', shapeSquare: squareFen, shapeConfig: { size, text, style, position },
            ...(pixelArt ? { pixelArt } : {})
        };
        addedMetrics.push(shape);
        return shape;
    }

    function addTextWithBorder(squareFen, size, text, style, position) {
        addText(squareFen, size, text, style, position);
        const halo = addText(squareFen, size + 0.35, text, 'opacity: 0.75; filter: sepia(2) brightness(4);', position);
        if(halo.pixelArt) halo.pixelArt = 'halo';
    }

    function renderDanger(piece, emoji) {
        if(piece.captureDanger)
            addTextWithBorder(BoardAnal.indexToFen(piece.position), 1.5, emoji, 'opacity: 1;', [0.3, 0.1]);
    }

    function renderSafe(pos) {
        fillSquare(pos, 'opacity: 0.30; fill: cyan;');
    }

    function renderPlayerOnly(pos) {
        fillSquare(pos, `opacity: 0.30; fill: ${renderSquareAsDots ? 'lawngreen' : 'green'};`);
    }

    function renderEnemyOnly(pos) {
        fillSquare(pos, 'opacity: 0.30; fill: red;');
    }

    function renderContested(obj) {
        const pos = obj.square;
        const { playerCount, enemyCount } = obj.counts;
        const countDifference = playerCount - enemyCount;
        if(renderSquareAsDots) {
            fillSquare(pos, 'fill: orange;', countDifference < 0 ? 'stroke: red; stroke-width: 0.12em;' : '');
            return;
        }
        const rating = Math.floor((playerCount + enemyCount) / 2);
        const opacity = Math.min(0.1 + rating / 12, 0.85);
        const squareFen = BoardAnal.indexToFen(pos);
        if(countDifference !== 0)
            addText(squareFen, 0.8, `${countDifference >= 0 ? '+' : ''}${countDifference}`,
                'opacity: 1; font-weight: 900;', [-0.8, 0.8]);
        for(let i = 0; i < rating; i++)
            addTextWithBorder(squareFen, 1.5, '🔥', 'opacity: 1;', [-0.8, 0.8 - i / 10]);
        fillSquare(pos, `opacity: ${opacity}; fill: orange;`);
    }

    const LONG_RANGE_MIN_LENGTH = 3;
    const DIAGONALS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    const STRAIGHTS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

    function getRangeLinePosition(from, to) {
        const [fromY, fromX] = from;
        const [toY, toX] = to;
        if(fromY === toY) return { line: `rank:${fromY}`, index: Math.min(fromX, toX) };
        if(fromX === toX) return { line: `file:${fromX}`, index: Math.min(fromY, toY) };
        if((toX - fromX) === (toY - fromY))
            return { line: `diagonal:positive:${fromX - fromY}`, index: Math.min(fromY, toY) };
        return { line: `diagonal:negative:${fromX + fromY}`, index: Math.min(fromY, toY) };
    }

    function collectLongRangeEdges(pieces, side, directions, edges) {
        pieces.forEach(piece => {
            const [y, x] = piece.position;
            const seen = new Set(piece.paths.map(pos => pos.join(',')));
            for(const [dy, dx] of directions) {
                let length = 0;
                while(seen.has(`${y + dy * (length + 1)},${x + dx * (length + 1)}`)) length++;
                if(length < LONG_RANGE_MIN_LENGTH) continue;
                for(let step = 0; step < length; step++) {
                    const first = [y + dy * step, x + dx * step];
                    const second = [y + dy * (step + 1), x + dx * (step + 1)];
                    const [from, to] = first[0] < second[0]
                        || (first[0] === second[0] && first[1] < second[1])
                        ? [first, second] : [second, first];
                    const edgeKey = `${from.join(',')}|${to.join(',')}`;
                    let edge = edges.get(edgeKey);
                    if(!edge) {
                        edge = { from, to, sides: new Set(), ...getRangeLinePosition(from, to) };
                        edges.set(edgeKey, edge);
                    }
                    edge.sides.add(side);
                }
            }
        });
    }

    function drawRangeLine(from, to, color, shared = false) {
        const scale = Math.round((squareSize || 100) / 5) / 20;
        addedMetrics.push({
            shapeType: 'arrow', shapeSquare: [BoardAnal.indexToFen(from), BoardAnal.indexToFen(to)],
            shapeConfig: {
                lineWidth: 0.01, arrowheadWidth: 0.01, arrowheadHeight: 0.01,
                startOffset: shared ? 14 : 0.01,
                style: `fill: ${color}; stroke: ${color}; stroke-width: ${6 * scale}; stroke-linejoin: round; stroke-linecap: round; opacity: ${shared ? 0.75 : 0.3}; pointer-events: none;`
            }
        });
    }

    function renderLongRange(piecesBySide, directions) {
        const edges = new Map();
        collectLongRangeEdges(piecesBySide.player, 'lime', directions, edges);
        collectLongRangeEdges(piecesBySide.enemy, 'red', directions, edges);
        const soloLines = new Map();
        edges.forEach(edge => {
            if(edge.sides.size === 2) {
                drawRangeLine(edge.from, edge.to, edge.index % 2 === 0 ? 'lime' : 'red', true);
                return;
            }
            const color = edge.sides.has('lime') ? 'lime' : 'red';
            const key = `${edge.line}|${color}`;
            if(!soloLines.has(key)) soloLines.set(key, []);
            soloLines.get(key).push(edge);
        });
        soloLines.forEach(lineEdges => {
            lineEdges.sort((a, b) => a.index - b.index);
            let run = [];
            const drawRun = () => {
                if(!run.length) return;
                drawRangeLine(run[0].from, run[run.length - 1].to,
                    run[0].sides.has('lime') ? 'lime' : 'red');
                run = [];
            };
            lineEdges.forEach(edge => {
                if(run.length && edge.index !== run[run.length - 1].index + 1) drawRun();
                run.push(edge);
            });
            drawRun();
        });
    }

    const analResult = analysis?.result;
    if(analResult && renderPieceLongRange)
        renderLongRange({
            player: showOwnVision ? analResult.player : [], enemy: showEnemyVision ? analResult.enemy : []
        }, DIAGONALS);
    if(analResult && renderPieceLongRangeStraight)
        renderLongRange({
            player: showOwnVision ? analResult.player : [], enemy: showEnemyVision ? analResult.enemy : []
        }, STRAIGHTS);

    if(analResult && renderKnightVision) {
        const renderKnightDirections = (pieces, color) => {
            pieces.filter(piece => /^[nN]$/.test(piece.piece)).forEach(piece => {
                piece.paths.forEach(target => {
                    const scale = Math.round((squareSize || 100) / 5) / 20;
                    const arrowheadWidth = 26;
                    const arrowheadHeight = arrowheadWidth * Math.sqrt(3) / 2;
                    const arrowheadShaftLength = 4;
                    addedMetrics.push({
                        shapeType: 'arrow',
                        pixelArt: 'knight',
                        shapeSquare: [BoardAnal.indexToFen(piece.position), BoardAnal.indexToFen(target)],
                        shapeConfig: {
                            lineWidth: 13, arrowheadWidth, arrowheadHeight,
                            startOffset: Math.sqrt(5) * 100 - arrowheadHeight - arrowheadShaftLength,
                            style: `fill: ${color}; stroke: rgb(0 0 0 / 45%); stroke-width: ${3 * scale}; stroke-linejoin: round; stroke-linecap: round; opacity: 0.65; pointer-events: none;`
                        }
                    });
                });
            });
        };
        if(showOwnVision) renderKnightDirections(analResult.player, 'lime');
        if(showEnemyVision) renderKnightDirections(analResult.enemy, 'red');
    }
    if(analResult && renderPiecePlayerCapture)
        analResult.player.forEach(piece => renderDanger(piece, '💧'));
    if(analResult && renderPieceEnemyCapture)
        analResult.enemy.forEach(piece => renderDanger(piece, '🩸'));
    if(analResult && renderSquarePlayer) {
        analResult.squares.playerOnly.forEach(renderPlayerOnly);
        if(onlyRenderSquarePlayer)
            analResult.squares.contested.forEach(obj => renderPlayerOnly(obj.square));
    }
    if(analResult && renderSquareEnemy) {
        analResult.squares.enemyOnly.forEach(renderEnemyOnly);
        if(onlyRenderSquareEnemy)
            analResult.squares.contested.forEach(obj => renderEnemyOnly(obj.square));
    }
    if(analResult && renderSquareContested) analResult.squares.contested.forEach(renderContested);
    if(analResult && renderSquareSafe) analResult.squares.safe.forEach(renderSafe);
    return addedMetrics;
}

export function createPieceEvalShapes(values) {
    return Object.entries(values).filter(([, value]) => Number.isFinite(value.eval)).map(([square, value]) => ({
        shapeType: 'text', shapeSquare: square, shapeConfig: {
            size: 1, text: Math.abs(value.eval) >= 10 ? value.eval.toFixed(0) : value.eval.toFixed(1),
            style: 'opacity: 0.5; font-weight: 800;', position: [0.67, 0.8]
        }
    }));
}
