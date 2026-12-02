(() => {
    const board = document.getElementById('board');
    const intro = new BoardIntro(board);
    const evalBar = document.getElementById('evaluation-bar-template').content.firstElementChild.cloneNode(true);
    const evalWhite = evalBar.querySelector('#evaluation-white');
    const evalChange = evalBar.querySelector('#evaluation-change');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let evaluationPaint = null, evaluationFrame = null;
    function clearEvaluationChange() {
        cancelAnimationFrame(evaluationFrame);
        evaluationFrame = null;
        evalChange.replaceChildren();
        evalWhite.removeAttribute('visibility');
    }
    function animateEvaluationChange(paint, target, horizontal, whiteAtStart, length) {
        clearEvaluationChange();
        const starts = paint.columns.slice();
        paint.target = target;
        evalWhite.setAttribute('visibility', 'hidden');
        const rects = starts.map(() => {
            const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('fill', '#f2f2f2');
            evalChange.appendChild(rect);
            return rect;
        });
        const started = performance.now();
        function draw(now) {
            const elapsed = now - started;
            if(elapsed >= 260) {
                paint.columns.fill(target);
                clearEvaluationChange();
                return;
            }
            for(const [index, rect] of rects.entries()) {
                const progress = Math.max(0, Math.min(1, (elapsed - index * 8) / 220));
                const distance = Math.abs(target - starts[index]);
                const moved = progress === 1 ? distance : Math.floor(distance * (1 - (1 - progress) ** 3) / 4) * 4;
                const current = starts[index] + Math.sign(target - starts[index]) * moved;
                paint.columns[index] = current;
                const start = whiteAtStart ? 0 : current;
                const size = whiteAtStart ? current : length - current;
                rect.setAttribute('x', horizontal ? start : index * 4);
                rect.setAttribute('y', horizontal ? index * 4 : start);
                rect.setAttribute('width', horizontal ? size : 4);
                rect.setAttribute('height', horizontal ? 4 : size);
            }
            evaluationFrame = requestAnimationFrame(draw);
        }
        draw(started);
    }
    const rawOutput = document.getElementById('raw-engine-output-template').content.firstElementChild.cloneNode(true);
    const outputMeasure = document.createElement('canvas').getContext('2d');
    let output = null;
    let evaluation = null, evaluationOrientation = 'w';
    function drawEvaluation() {
        if(!evaluation || !evalBar.parentNode) return;
        const boardRect = board.getBoundingClientRect();
        const side = evaluation.side || 'right';
        const offset = evaluation.offset || 0;
        const horizontal = side === 'top' || side === 'bottom';
        Object.assign(evalBar.style, {
            width: `${horizontal ? boardRect.width : 24}px`, height: `${horizontal ? 24 : boardRect.height}px`,
            left: `${side === 'left' ? boardRect.left - 29 - offset : side === 'right' ? boardRect.right + 5 + offset : boardRect.left}px`,
            top: `${side === 'top' ? boardRect.top - 29 - offset : side === 'bottom' ? boardRect.bottom + 5 + offset : boardRect.top}px`
        });
        const { width, height } = evalBar.getBoundingClientRect();
        evalBar.setAttribute('viewBox', `0 0 ${width} ${height}`);
        for(const rect of evalBar.querySelectorAll('clipPath rect, #evaluation-black')) {
            rect.setAttribute('width', width);
            rect.setAttribute('height', height);
        }
        const whiteWidth = horizontal ? width * evaluation.whiteShare : width;
        const whiteHeight = horizontal ? height : height * evaluation.whiteShare;
        evalWhite.setAttribute('width', whiteWidth);
        evalWhite.setAttribute('height', whiteHeight);
        evalWhite.setAttribute('x', horizontal && evaluationOrientation === 'b' ? width - whiteWidth : 0);
        evalWhite.setAttribute('y', !horizontal && evaluationOrientation === 'w' ? height - whiteHeight : 0);
        const border = evalBar.querySelector('#evaluation-border');
        border.setAttribute('width', Math.max(0, width - 2));
        border.setAttribute('height', Math.max(0, height - 2));
        evalBar.querySelector('#evaluation-ink').setAttribute('opacity', evaluation.opacity);
        const whiteAtStart = horizontal ? evaluationOrientation === 'w' : evaluationOrientation === 'b';
        const boundary = (horizontal ? width : height) * (whiteAtStart ? evaluation.whiteShare : 1 - evaluation.whiteShare);
        const key = JSON.stringify([width, height, side, evaluationOrientation]);
        if(!evaluationPaint || evaluationPaint.key !== key || reducedMotion.matches) {
            clearEvaluationChange();
            evaluationPaint = { key, target: boundary, columns: Array(6).fill(boundary) };
        } else if(evaluationPaint.target !== boundary) {
            animateEvaluationChange(evaluationPaint, boundary, horizontal, whiteAtStart, horizontal ? width : height);
        }
    }
    reducedMotion.addEventListener('change', drawEvaluation);
    function drawOutput() {
        if(!output || !rawOutput.parentNode) return;
        const rect = board.getBoundingClientRect(), side = output.side;
        const barOffset = (evaluation && (evaluation.side || 'right') === side ? 29 : 0) + (output.offset || 0);
        const width = side === 'bottom' ? rect.width : 320;
        const height = side === 'bottom' ? 160 : rect.height;
        Object.assign(rawOutput.style, {
            width: `${width}px`, height: `${height}px`,
            left: `${side === 'left' ? rect.left - 325 - barOffset : side === 'right' ? rect.right + 5 + barOffset : rect.left}px`,
            top: `${side === 'bottom' ? rect.bottom + 5 + barOffset : rect.top}px`
        });
        rawOutput.querySelector('g').setAttribute('opacity', output.opacity);
        const border = rawOutput.querySelector('#raw-engine-output-border');
        border.setAttribute('width', width - 1);
        border.setAttribute('height', height - 1);
        const text = rawOutput.querySelector('text');
        outputMeasure.font = getComputedStyle(text).font;
        const glyph = outputMeasure.measureText('M');
        const columns = Math.max(1, Math.floor((width - 20) / glyph.width));
        const metrics = outputMeasure.measureText(`Mg${output.lines.join('')}`);
        const ascent = Math.ceil(Math.max(metrics.fontBoundingBoxAscent, metrics.actualBoundingBoxAscent));
        const descent = Math.ceil(Math.max(metrics.fontBoundingBoxDescent, metrics.actualBoundingBoxDescent));
        const wrapped = output.lines.flatMap((line, entry) => {
            const chars = Array.from(line);
            const lines = [];
            do { lines.push({ text: chars.splice(0, columns).join(''), entry }); } while(chars.length);
            return lines;
        });
        const visible = [];
        let used = 0;
        for(let i = wrapped.length - 1; i >= 0; i--) {
            const row = wrapped[i], next = visible.at(-1);
            const needed = next ? 16 + (row.entry !== next.entry ? 6 : 0) : ascent + descent;
            if(used + needed > height - 20) break;
            visible.push(row);
            used += needed;
        }
        visible.reverse();
        const fragment = document.createDocumentFragment(), separators = document.createDocumentFragment();
        let baseline = 10 + ascent + (visible.length < wrapped.length ? Math.max(0, height - 20 - used) : 0);
        for(const [index, line] of visible.entries()) {
            if(index) {
                const previous = baseline;
                baseline += 16;
                if(line.entry !== visible[index - 1].entry) {
                    baseline += 6;
                    const separator = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                    const y = (previous + descent + baseline - ascent) / 2;
                    separator.setAttribute('x1', '10');
                    separator.setAttribute('x2', String(width - 10));
                    separator.setAttribute('y1', String(y));
                    separator.setAttribute('y2', String(y));
                    separators.appendChild(separator);
                }
            }
            const span = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
            span.setAttribute('x', '10');
            span.setAttribute('y', String(baseline));
            if(line.entry === output.lines.length - 1) span.setAttribute('fill', '#eeeae2');
            span.textContent = line.text;
            fragment.appendChild(span);
        }
        text.replaceChildren(fragment);
        rawOutput.querySelector('#raw-engine-output-separators').replaceChildren(separators);
    }
    new ResizeObserver(() => { drawEvaluation(); drawOutput(); }).observe(board);
    const pixelIcons = ScreenOverlayArt.icons;
    const tacticalArt = ['thread', 'fork', 'defender', 'clasp', 'forkMark', 'chain', 'step', 'crown', 'gate'];
    function pixelPath(points, pixel, close = false) {
        const grid = points.map(([x, y]) => [Math.round(x / pixel), Math.round(y / pixel)]);
        let d = `M${grid[0][0] * pixel} ${grid[0][1] * pixel}`;
        // Stair-step in board coordinates, so the pixels never rotate with the line.
        for(let index = 0; index < grid.length - (close ? 0 : 1); index++) {
            let [x, y] = grid[index];
            const [endX, endY] = grid[(index + 1) % grid.length];
            const dx = Math.abs(endX - x), dy = -Math.abs(endY - y);
            const sx = Math.sign(endX - x), sy = Math.sign(endY - y);
            let error = dx + dy;
            while(x !== endX || y !== endY) {
                const twice = 2 * error;
                if(twice >= dy) { error += dy; x += sx; d += `H${x * pixel}`; }
                if(twice <= dx) { error += dx; y += sy; d += `V${y * pixel}`; }
            }
        }
        return d + (close ? 'Z' : '');
    }
    class ScreenOverlayDrawer extends UniversalBoardDrawer {
        createTextOnSquare(square, config) {
            if(!config?.pixelIcon) return super.createTextOnSquare(square, config);
            const art = pixelIcons[config.pixelIcon];
            const height = 20 * (config.size || 1) * this.singleSquareSize / 100;
            const svg = ScreenOverlayArt.createIcon(this.document, config.pixelIcon);
            svg.setAttribute('width', height * art.rows[0].length / art.rows.length);
            svg.setAttribute('height', height);
            svg.setAttribute('data-pixel-icon', config.pixelIcon);
            svg.setAttribute('aria-label', config.text);
            svg.setAttribute('role', 'img');
            svg.style.cssText = config.style || '';
            svg.style.color = svg.style.fill;
            svg.style.shapeRendering = 'crispEdges';
            return svg;
        }

        setTextPosition(square, originalElement, config, newElement = originalElement) {
            if(!config?.pixelIcon) return super.setTextPosition(square, originalElement, config, newElement);
            const coordinate = this.squareSvgCoordinates.find(item => this.coordinateToFen(item.coordinates) === square);
            if(!coordinate || !originalElement || !newElement)
                return this.reportError('Board drawer cannot position an unavailable pixel icon.');
            const [x, y] = coordinate.positions, [offsetX, offsetY] = config.position || [0, 0];
            const width = Number(newElement.getAttribute('width')), height = Number(newElement.getAttribute('height'));
            originalElement.setAttribute('x', x - width / 2 + this.singleSquareSize * offsetX / 2);
            originalElement.setAttribute('y', y - height / 2 - this.singleSquareSize * offsetY / 2);
        }

        createArrowBetweenPositions(from, to, config) {
            const arrow = super.createArrowBetweenPositions(from, to, config);
            if(!arrow || !config?.pixelKnight && !config?.pixelArrow) return arrow;
            const pixel = Math.max(1, Math.round(this.singleSquareSize / 32));
            const matrix = arrow.transform.baseVal.consolidate().matrix;
            const target = arrow.points.getItem(3).matrixTransform(matrix);
            const path = this.document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.style.cssText = arrow.style.cssText;
            path.style.shapeRendering = 'crispEdges';
            if(config.pixelArrow === 'thread' || config.pixelArrow === 'defender') {
                const [x, y] = this.squareSvgCoordinates.find(item => this.coordinateToFen(item.coordinates) === from).positions;
                const length = Math.hypot(target.x - x, target.y - y);
                const dx = (target.x - x) / length, dy = (target.y - y) / length, gap = this.singleSquareSize * 0.2;
                path.setAttribute('d', pixelPath([[x + dx * gap, y + dy * gap],
                    [target.x - dx * gap, target.y - dy * gap]], pixel));
                Object.assign(path.style, { fill: 'none', stroke: config.pixelArrow === 'defender' ? arrow.style.fill : '#4b504c',
                    strokeWidth: config.pixelArrow === 'defender' ? pixel * 1.5 : pixel,
                    strokeDasharray: `${pixel * 2} ${pixel * 3}`, strokeLinecap: 'square' });
                return path;
            }
            const length = this.singleSquareSize * 0.22, width = this.singleSquareSize * 0.44;
            const thickness = this.singleSquareSize * 0.085;
            const points = [
                [-length / 2, -width / 2], [length / 2, 0], [-length / 2, width / 2],
                [-length / 2, width / 2 - thickness], [length / 2 - thickness, 0],
                [-length / 2, -width / 2 + thickness]
            ].map(([along, across]) => {
                const x = target.x - matrix.c * along + matrix.a * across;
                const y = target.y - matrix.d * along + matrix.b * across;
                return [x, y];
            });
            path.setAttribute('d', pixelPath(points, pixel, true));
            Object.assign(path.style, {
                fill: config.pixelKnight ? arrow.style.fill === 'lime' ? '#8fc6b2' : '#d78e86' : arrow.style.fill,
                stroke: '#333', strokeWidth: Math.max(1, pixel / 2),
                strokeLinejoin: 'miter', strokeLinecap: 'square', shapeRendering: 'crispEdges'
            });
            return path;
        }
    }
    const drawer = new ScreenOverlayDrawer(board, { prepend: true });
    function installCoverageFilter() {
        const defs = document.getElementById('dither-definitions').content.cloneNode(true);
        const tile = document.createElement('canvas');
        tile.width = tile.height = 8;
        const ctx = tile.getContext('2d');
        // Ordered coverage stays still, including during idle frames. Threshold the
        // finished SVG so overlapping arrows, fills, and text keep their paint order.
        for(let y = 0; y < 8; y++) for(let x = 0; x < 8; x++) {
            let rank = 0;
            for(let bit = 0; bit < 3; bit++)
                rank = 4 * rank + 2 * (((x ^ y) >> bit) & 1) + ((y >> bit) & 1);
            ctx.globalAlpha = (rank + 0.5) / 64;
            ctx.fillRect(x, y, 1, 1);
        }
        const image = defs.querySelector('feImage');
        image.setAttribute('href', tile.toDataURL());
        // Interpolating threshold values changes coverage on scaled displays.
        let tileScale, resolution;
        function fitTile() {
            const scale = window.devicePixelRatio;
            if(tileScale === scale) return;
            tileScale = scale;
            image.setAttribute('width', 8 / scale);
            image.setAttribute('height', 8 / scale);
            resolution?.removeEventListener('change', fitTile);
            resolution = matchMedia(`(resolution: ${scale}dppx)`);
            resolution.addEventListener('change', fitTile);
        }
        fitTile();
        document.body.appendChild(defs);
        return fitTile;
    }
    let fitTile = null, dithered = false;
    // Solid pixels can be toggled live, so the filter is installed once and then switched.
    function setDither(enabled) {
        if(enabled) {
            fitTile ||= installCoverageFilter();
            fitTile();
        }
        if(dithered === enabled) return;
        dithered = enabled;
        drawer.boardContainerElem.style.filter = enabled ? 'url(#overlay-dither)' : '';
        evalBar.style.filter = enabled ? 'url(#overlay-dither)' : '';
        rawOutput.style.filter = enabled ? 'url(#overlay-dither)' : '';
    }
    const corners = document.getElementById('board-corners').content.firstElementChild.cloneNode(true);
    const shapes = new Map();
    const updateShapes = drawer.updateShapes.bind(drawer);
    drawer.updateShapes = () => {
        updateShapes();
        for(const item of shapes.values()) {
            if(item.element.style.display !== item.display) item.element.style.display = item.display;
        }
    };
    let dimensions = '8,8';
    let orientation = 'w';
    let hoveredSquare = null;
    window.screenOverlay.onPointer?.(square => {
        hoveredSquare = square;
        for(const item of shapes.values()) if(item.hoverSquare) {
            item.display = square === item.hoverSquare ? item.baseDisplay : 'none';
            item.element.style.display = item.display;
        }
    });
    reducedMotion.addEventListener('change', () => {
        if(reducedMotion.matches) for(const item of shapes.values()) item.assembly?.cancel();
    });

    window.screenOverlay.onSnapshot(snapshot => {
        setDither(snapshot.dither === true);
        evaluation = snapshot.evalBar;
        output = snapshot.rawEngineOutput;
        evaluationOrientation = snapshot.orientation;
        if(evaluation && !evalBar.parentNode) document.body.appendChild(evalBar);
        else if(!evaluation && evalBar.parentNode) {
            clearEvaluationChange();
            evaluationPaint = null;
            evalBar.remove();
        }
        if(output && !rawOutput.parentNode) document.body.appendChild(rawOutput);
        else if(!output && rawOutput.parentNode) rawOutput.remove();
        const side = evaluation?.side || 'right';
        const insets = { left: 0, right: 0, top: 0, bottom: 0 };
        if(evaluation) insets[side] += 29;
        if(output) insets[output.side] += output.side === 'bottom' ? 165 : 325;
        board.style.width = snapshot.boardRect ? `${snapshot.boardRect.width}px` : `calc(100% - ${insets.left + insets.right}px)`;
        board.style.height = snapshot.boardRect ? `${snapshot.boardRect.height}px` : `calc(100% - ${insets.top + insets.bottom}px)`;
        board.style.marginLeft = `${snapshot.boardRect?.x ?? insets.left}px`;
        board.style.marginTop = `${snapshot.boardRect?.y ?? insets.top}px`;
        drawEvaluation();
        drawOutput();
        if(!(intro.result && intro.canvas)) {
            if(!dithered || !snapshot.boardCorners) intro.cancel();
            else if(snapshot.boardResult) intro.start(snapshot.boardResult);
            else if(snapshot.boardIntro) intro.start(null, snapshot);
        }
        const nextDimensions = snapshot.dimensions.join(',');
        if(dimensions !== nextDimensions) {
            // Existing positions may no longer be valid on the new board.
            for(const item of shapes.values()) item.element.remove();
            shapes.clear();
            drawer.addedShapes = [];
            dimensions = nextDimensions;
            drawer.setBoardDimensions(snapshot.dimensions);
        }
        if(orientation !== snapshot.orientation) {
            orientation = snapshot.orientation;
            drawer.setOrientation(orientation);
        }
        const activeShapes = snapshot.shapes.filter(shape => dithered ? shape.pixelArt !== 'halo' : !tacticalArt.includes(shape.pixelArt));
        const ids = new Set(activeShapes.map(shape => shape.id));
        for(const [id, item] of shapes) {
            if(!ids.has(id)) {
                item.element.remove();
                shapes.delete(id);
                drawer.addedShapes = drawer.addedShapes.filter(shape => shape.element !== item.element);
            }
        }
        if(!snapshot.boardCorners && corners.parentNode) corners.remove();
        const orderedElements = snapshot.boardCorners ? [corners] : [];
        for(const shape of activeShapes) {
            const pixelKnight = dithered && shape.pixelArt === 'knight';
            const pixelIcon = dithered && shape.type === 'text' && pixelIcons[shape.pixelArt] ? shape.pixelArt : null;
            const pixelArrow = dithered && ['thread', 'fork', 'defender'].includes(shape.pixelArt) ? shape.pixelArt : null;
            const geometry = JSON.stringify([shape.type, shape.positions, shape.config, pixelKnight, pixelIcon, pixelArrow]);
            let item = shapes.get(shape.id);
            let created = false;
            if(item && item.geometry !== geometry) {
                item.element.remove();
                drawer.addedShapes = drawer.addedShapes.filter(added => added.element !== item.element);
                shapes.delete(shape.id);
                item = null;
            }
            if(!item) {
                const config = pixelKnight || pixelIcon || pixelArrow
                    ? { ...shape.config, pixelKnight, pixelIcon, pixelArrow } : shape.config;
                const element = drawer.createShape(shape.type, shape.positions, config);
                if(!element) continue;
                item = { element, geometry, display: shape.display, animationKey: null, animations: [] };
                shapes.set(shape.id, item);
                created = true;
            }
            item.hoverSquare = shape.hoverSquare;
            item.baseDisplay = shape.display;
            item.display = shape.hoverSquare && hoveredSquare !== shape.hoverSquare ? 'none' : shape.display;
            if(item.element.style.display !== item.display) item.element.style.display = item.display;
            if(tacticalArt.includes(shape.pixelArt)) item.element.setAttribute('data-tactical-art', shape.pixelArt);
            const ariaLabel = shape.ariaLabel ?? (pixelIcon ? shape.config.text : undefined);
            if(ariaLabel !== undefined) {
                if(item.element.getAttribute('aria-label') !== ariaLabel)
                    item.element.setAttribute('aria-label', ariaLabel);
            } else if(item.element.hasAttribute('aria-label')) item.element.removeAttribute('aria-label');
            let title = item.element.querySelector('title');
            if(shape.title !== undefined) {
                if(!title) {
                    title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
                    item.element.appendChild(title);
                }
                if(title.textContent !== shape.title) title.textContent = shape.title;
            } else title?.remove();
            orderedElements.push(item.element);
            const animationKey = JSON.stringify(shape.animations);
            if(item.animationKey !== animationKey) {
                item.animations.forEach(animation => animation.cancel());
                item.animations = shape.animations.map(({ keyframes, options, start }) => {
                    try {
                        const animation = item.element.animate(keyframes, options);
                        animation.currentTime = Date.now() - start;
                        return animation;
                    } catch { return null; }
                }).filter(Boolean);
                item.animationKey = animationKey;
            }
            if(created && tacticalArt.includes(shape.pixelArt) && !shape.hoverSquare && !reducedMotion.matches)
                item.assembly = item.element.animate([{ opacity: 0 }, { opacity: Number(item.element.style.opacity || 1) }],
                    { duration: 180, easing: 'steps(4, end)' });
        }
        const isTextLayer = element => element.localName === 'text' || element.hasAttribute('data-pixel-icon');
        orderedElements.sort((a, b) => Number(isTextLayer(a)) - Number(isTextLayer(b)));
        const children = drawer.boardContainerElem.children;
        if(children.length !== orderedElements.length || orderedElements.some((element, index) => children[index] !== element)) {
            for(const element of orderedElements) drawer.boardContainerElem.appendChild(element);
        }
    });
})();
