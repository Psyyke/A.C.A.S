import { setVisible, createEl, isMiniBoard } from './util.js';
import { colors, letters, Notation } from './types.js';
import { createElement as createSVG, setAttributes } from './svg.js';
// Need to support up to 16 ranks or files
// Since some countries never had variants that big, some letters and numbers here are theoretical
const LETTER_ENGLISH = letters;
const LETTER_THAI = ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ', 'ช', 'ญ', 'ต', 'ถ', 'ท', 'น', 'ป', 'ผ', 'พ', 'ม'];
const NUMBER_ARABIC = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16'];
const NUMBER_JANGGI = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '1', '2', '3', '4', '5', '6'];
const NUMBER_HANZI = [
    '一',
    '二',
    '三',
    '四',
    '五',
    '六',
    '七',
    '八',
    '九',
    '十',
    '十一',
    '十二',
    '十三',
    '十四',
    '十五',
    '十六',
];
const NUMBER_THAI = ['๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙', '๑๐', '๑๑', '๑๒', '๑๓', '๑๔', '๑๕', '๑๖'];
const coordFormat = {
    [Notation.ALGEBRAIC]: [
        {
            coords: LETTER_ENGLISH,
            position: 'bottom',
            direction: 'forward',
        },
        {
            coords: NUMBER_ARABIC,
            position: 'side',
            direction: 'forward',
        },
    ],
    [Notation.SHOGI_ENGLET]: [
        {
            coords: NUMBER_ARABIC,
            position: 'top',
            direction: 'backward',
        },
        {
            coords: LETTER_ENGLISH,
            position: 'side',
            direction: 'backward',
        },
    ],
    [Notation.SHOGI_ARBNUM]: [
        {
            coords: NUMBER_ARABIC,
            position: 'top',
            direction: 'backward',
        },
        {
            coords: NUMBER_ARABIC,
            position: 'side',
            direction: 'backward',
        },
    ],
    [Notation.SHOGI_HANNUM]: [
        {
            coords: NUMBER_ARABIC,
            position: 'top',
            direction: 'backward',
        },
        {
            coords: NUMBER_HANZI,
            position: 'side',
            direction: 'backward',
        },
    ],
    [Notation.JANGGI]: [
        {
            coords: NUMBER_ARABIC,
            position: 'bottom',
            direction: 'forward',
        },
        {
            coords: NUMBER_JANGGI,
            position: 'side',
            direction: 'backward',
        },
    ],
    [Notation.XIANGQI_ARBNUM]: [
        {
            coords: NUMBER_ARABIC,
            position: 'top',
            direction: 'forward',
            noBlackReverse: true,
        },
        {
            coords: NUMBER_ARABIC,
            position: 'bottom',
            direction: 'backward',
            noBlackReverse: true,
        },
    ],
    [Notation.XIANGQI_HANNUM]: [
        {
            coords: NUMBER_ARABIC,
            position: 'top',
            direction: 'forward',
            noBlackReverse: true,
        },
        {
            coords: NUMBER_HANZI,
            position: 'bottom',
            direction: 'backward',
            noBlackReverse: true,
        },
    ],
    [Notation.THAI_ALGEBRAIC]: [
        {
            coords: LETTER_THAI,
            position: 'bottom',
            direction: 'forward',
        },
        {
            coords: NUMBER_THAI,
            position: 'side',
            direction: 'forward',
        },
    ],
};
export function renderWrap(element, s) {
    // .cg-wrap (element passed to Chessground)
    //   cg-container
    //     cg-board
    //     svg.cg-shapes
    //       defs
    //       g.cg-areas, g.cg-circles, g.cg-arrows
    //     svg.cg-custom-svgs
    //       g
    //     cg-auto-pieces
    //     coords.ranks
    //     coords.files
    //     piece.ghost
    element.innerHTML = '';
    // ensure the cg-wrap class is set
    // so bounds calculation can use the CSS width/height values
    // add that class yourself to the element before calling chessground
    // for a slight performance improvement! (avoids recomputing style)
    element.classList.add('cg-wrap');
    for (const c of colors)
        element.classList.toggle('orientation-' + c, s.orientation === c);
    element.classList.toggle('manipulable', !s.viewOnly);
    const container = createEl('cg-container');
    element.appendChild(container);
    const extension = createEl('extension');
    container.appendChild(extension);
    const board = createEl('cg-board');
    const squaresSvg = createSquaresSvg(s.dimensions);
    board.appendChild(squaresSvg);
    container.appendChild(board);
    let pocketBottom, pocketTop;
    if (isMiniBoard(element)) {
        if (s.boardState.pockets) {
            pocketBottom = createEl('pocketBottom');
            pocketTop = createEl('pocketTop');
            container.insertBefore(s.orientation === 'white' ? pocketTop : pocketBottom, board);
            container.insertBefore(s.orientation === 'white' ? pocketBottom : pocketTop, board.nextSibling);
        }
    }
    let svg;
    let customSvg;
    let autoPieces;
    if (s.drawable.visible) {
        const width = s.dimensions.width;
        const height = s.dimensions.height;
        svg = setAttributes(createSVG('svg'), {
            class: 'cg-shapes',
            viewBox: `${-width / 2} ${-height / 2} ${width} ${height}`,
            preserveAspectRatio: 'xMidYMid slice',
        });
        svg.appendChild(createSVG('defs'));
        for (const layer of ['areas', 'circles', 'arrows'])
            svg.appendChild(setAttributes(createSVG('g'), { class: 'cg-' + layer }));
        customSvg = setAttributes(createSVG('svg'), {
            class: 'cg-custom-svgs',
            viewBox: `${-(width - 1) / 2} ${-(height - 1) / 2} ${width} ${height}`,
            preserveAspectRatio: 'xMidYMid slice',
        });
        customSvg.appendChild(createSVG('g'));
        autoPieces = createEl('cg-auto-pieces');
        container.appendChild(svg);
        container.appendChild(customSvg);
        container.appendChild(autoPieces);
    }
    if (s.coordinates) {
        coordFormat[s.notation].forEach(f => {
            const max = f.position === 'side' ? s.dimensions.height : s.dimensions.width;
            const pos = f.position; // TODO pos = f.position === 'side' ? s.ranksPosition : f.position;
            const coords = f.coords.slice(0, max);
            container.appendChild(renderCoords(coords, `${pos} ${f.direction}${f.noBlackReverse ? '' : ' ' + s.orientation}`));
        });
    }
    let ghost;
    if (s.draggable.enabled && s.draggable.showGhost) {
        ghost = createEl('piece', 'ghost');
        setVisible(ghost, false);
        container.appendChild(ghost);
    }
    return {
        pocketTop,
        pocketBottom,
        board,
        squaresSvg,
        container,
        wrap: element,
        ghost,
        svg,
        customSvg,
        autoPieces,
    };
}
let nextSquaresSvgId = 0;
function createRadialGradient(id, r, stops) {
    const grad = setAttributes(createSVG('radialGradient'), { id, cx: '50%', cy: '50%', r });
    for (const [offset, color] of stops) {
        grad.appendChild(setAttributes(createSVG('stop'), { offset, 'stop-color': color }));
    }
    return grad;
}
function createSquaresSvg(dimensions) {
    const gid = ++nextSquaresSvgId;
    const svg = setAttributes(createSVG('svg'), {
        class: 'cg-squares',
        viewBox: `0 0 ${dimensions.width} ${dimensions.height}`,
        preserveAspectRatio: 'none',
        'shape-rendering': 'crispEdges',
    });
    const defs = createSVG('defs');
    const moveDestId = `cg-sq-${gid}-move-dest`;
    const ocMoveDestId = `cg-sq-${gid}-oc-move-dest`;
    const premoveDestId = `cg-sq-${gid}-premove-dest`;
    const ocPremoveDestId = `cg-sq-${gid}-oc-premove-dest`;
    const checkId = `cg-sq-${gid}-check`;
    defs.appendChild(createRadialGradient(moveDestId, '70.71%', [
        ['22%', 'rgba(20, 85, 30, 0.5)'],
        ['22.8%', 'rgba(20, 85, 30, 0)'],
    ]));
    defs.appendChild(createRadialGradient(ocMoveDestId, '70.71%', [
        ['79.5%', 'rgba(20, 85, 0, 0)'],
        ['80.3%', 'rgba(20, 85, 0, 0.3)'],
    ]));
    defs.appendChild(createRadialGradient(premoveDestId, '70.71%', [
        ['22%', 'rgba(20, 30, 85, 0.5)'],
        ['22.8%', 'rgba(20, 30, 85, 0)'],
    ]));
    defs.appendChild(createRadialGradient(ocPremoveDestId, '70.71%', [
        ['79.5%', 'rgba(20, 30, 85, 0)'],
        ['80.3%', 'rgba(20, 30, 85, 0.2)'],
    ]));
    defs.appendChild(createRadialGradient(checkId, '70.71%', [
        ['0%', 'rgba(255, 0, 0, 1)'],
        ['25%', 'rgba(231, 0, 0, 1)'],
        ['89%', 'rgba(169, 0, 0, 0)'],
        ['100%', 'rgba(158, 0, 0, 0)'],
    ]));
    svg.appendChild(defs);
    svg.appendChild(createSVG('g'));
    svg.style.setProperty('--cg-move-dest', `url(#${moveDestId})`);
    svg.style.setProperty('--cg-oc-move-dest', `url(#${ocMoveDestId})`);
    svg.style.setProperty('--cg-premove-dest', `url(#${premoveDestId})`);
    svg.style.setProperty('--cg-oc-premove-dest', `url(#${ocPremoveDestId})`);
    svg.style.setProperty('--cg-check', `url(#${checkId})`);
    svg.cgSquareFills = {
        'last-move': 'rgba(155, 199, 0, 0.41)',
        'selected': 'rgba(20, 85, 30, 0.5)',
        'current-premove': 'rgba(20, 30, 85, 0.5)',
        'move-dest': `url(#${moveDestId})`,
        'move-dest oc': `url(#${ocMoveDestId})`,
        'premove-dest': `url(#${premoveDestId})`,
        'premove-dest oc': `url(#${ocPremoveDestId})`,
        'check': `url(#${checkId})`,
    };
    return svg;
}
function renderCoords(elems, className) {
    const el = createEl('coords', className);
    let f;
    for (const elem of elems) {
        f = createEl('coord');
        f.textContent = elem;
        el.appendChild(f);
    }
    return el;
}
//# sourceMappingURL=wrap.js.map