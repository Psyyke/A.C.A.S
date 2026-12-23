const ns = 'http://www.w3.org/2000/svg';
function node(name, attributes, content) {
    const result = document.createElementNS(ns, name);
    for(const [key, value] of Object.entries(attributes)) result.setAttribute(key, value);
    if(content !== undefined) result.textContent = content;
    return result;
}
export function drawLearningChart(svg, points, accuracy = false) {
    const W = 460, H = 185;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();
    if(!points.length) {
        svg.append(node('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', fill: '#4f6881', 'font-size': 13 }, 'Measurements appear after the baseline evaluation'));
        return;
    }
    const keys = accuracy ? ['trainAccuracy', 'validationAccuracy'] : ['trainLoss', 'validationLoss'];
    const max = accuracy ? 1 : Math.max(0.1, ...points.flatMap(point => keys.map(key => point[key]))) * 1.1;
    const left = 44, right = 446, top = 12, bottom = 156;
    const x = epoch => left + (right - left) * epoch / Math.max(1, points.at(-1).epoch);
    const y = value => bottom - (bottom - top) * value / max;
    // Crisp light plot surface inside the A.C.A.S chart panel
    svg.append(node('rect', { x: left, y: top, width: right - left, height: bottom - top, rx: 3, fill: '#ffffff' }));
    for(let i = 0; i <= 4; i++) {
        const value = max * i / 4, height = y(value);
        svg.append(node('line', { x1: left, x2: right, y1: height, y2: height, stroke: i === 0 ? '#b9ccd3' : '#e4edf0', 'stroke-width': i === 0 ? 1.4 : 1 }));
        svg.append(node('text', { x: left - 6, y: height + 4, 'text-anchor': 'end', fill: '#3b5660', 'font-size': 11.5 },
            accuracy ? `${Math.round(value * 100)}%` : value.toFixed(2)));
    }
    const lastEpoch = points.at(-1).epoch;
    const every = Math.max(1, Math.ceil(lastEpoch / 5));
    for(const point of points.filter(point => point.epoch % every === 0 || point === points.at(-1)))
        svg.append(node('text', { x: x(point.epoch), y: 175, 'text-anchor': 'middle', fill: '#3b5660', 'font-size': 11.5 }, point.epoch));
    // Subtle translucent emerald area under the training curve
    if(points.length > 1) {
        const areaPts = `${left},${bottom} ${points.map(point => `${x(point.epoch)},${y(point[keys[0]])}`).join(' ')} ${x(lastEpoch)},${bottom}`;
        svg.append(node('polygon', { points: areaPts, fill: '#2c8c5e', 'fill-opacity': '0.09' }));
    }
    const dense = points.length > 16;
    keys.forEach((key, index) => {
        const color = index ? '#d49526' : '#2c8c5e';
        svg.append(node('polyline', { points: points.map(point => `${x(point.epoch)},${y(point[key])}`).join(' '),
            fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...(index ? { 'stroke-dasharray': '6 4' } : {}) }));
        for(let i = 0; i < points.length; i++) {
            const point = points[i];
            const isEnd = i === 0 || i === points.length - 1;
            const visible = !dense || isEnd;
            const circle = node('circle', {
                cx: x(point.epoch), cy: y(point[key]),
                r: isEnd ? 3.6 : (visible ? 2.6 : 4),
                fill: visible ? color : 'transparent',
                ...(isEnd ? { stroke: '#ffffff', 'stroke-width': 1.5 } : {}),
            });
            circle.append(node('title', {}, `Epoch ${point.epoch}, ${index ? 'validation' : 'training'}: ${accuracy ? `${(point[key] * 100).toFixed(1)}%` : point[key].toFixed(4)}`));
            svg.append(circle);
        }
    });
}

export function showTrainingBoard(board, fen, move) {
    const placement = fen.split(' ')[0];
    const squares = [];
    let i = 0;
    for(const char of placement) {
        if(char === '/') continue;
        const pieces = /\d/.test(char) ? Array(Number(char)).fill(null) : [char];
        for(const piece of pieces) {
            const square = document.createElement('div'), coord = String.fromCharCode(97 + i % 8) + (8 - (i >> 3));
            square.className = `maia-square${((i >> 3) + i % 8) % 2 ? ' dark' : ''}${move?.includes(coord) ? ' target' : ''}`;
            if(piece) {
                const image = document.createElement('img'), color = piece === piece.toUpperCase() ? 'w' : 'b';
                image.src = new URL(`../../assets/images/pieces/staunty/${color}${piece.toUpperCase()}.svg`, import.meta.url).href;
                image.alt = ''; square.append(image);
            }
            squares.push(square); i++;
        }
    }
    board.replaceChildren(...squares);
    board.setAttribute('aria-label', `Processed position. Played move ${move || ''}. ${fen}`);
}
