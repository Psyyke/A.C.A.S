export function fitBookArrows(host) {
    const arrows = host.querySelector('.book-arrows'), container = host.querySelector('cg-container');
    if(!container) return;
    const outer = host.getBoundingClientRect(), inner = container.getBoundingClientRect();
    if(!inner.width) return;
    Object.assign(arrows.style, { left:`${inner.left - outer.left - host.clientLeft}px`,
        top:`${inner.top - outer.top - host.clientTop}px`, width:`${inner.width}px`, height:`${inner.height}px` });
}

export function bookArrow(code, orientation, config) {
    const center = square => {
        const file = square.charCodeAt(0) - 97, rank = Number(square[1]) - 1;
        return orientation === 'white' ? [(file + 0.5) * 100, (7.5 - rank) * 100]
            : [(7.5 - file) * 100, (rank + 0.5) * 100];
    };
    const [x, y] = center(code.slice(0, 2)), [tx, ty] = center(code.slice(2, 4));
    const distance = Math.hypot(tx - x, ty - y);
    const dx = (tx - x) / distance, dy = (ty - y) / distance;
    const point = (along, across) => `${x + dx * along - dy * across},${y + dy * along + dx * across}`;
    const halfLine = config.lineWidth / 2, halfHead = config.arrowheadWidth / 2, base = distance - config.arrowheadHeight;
    const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    polygon.setAttribute('points', [
        point(config.startOffset, -halfLine), point(base, -halfLine), point(base, -halfHead),
        point(distance, 0), point(base, halfHead), point(base, halfLine), point(config.startOffset, halfLine)
    ].join(' '));
    polygon.setAttribute('style', config.style);
    return polygon;
}
