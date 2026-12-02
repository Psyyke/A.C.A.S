const ScreenOverlayArt = (() => {
    const dropPixels = [
        '.....oo.....', '.....oo.....', '....occo....', '....occo....',
        '...occcco...', '...ocddco...', '..ocdddcco..', '..ocdddcco..',
        '.ocddccccco.', '.ocdcccccco.', 'occcccccccco', 'occcccccssso',
        '.occcccssso.', '.occccsssso.', '..osssssso..', '...oooooo...'
    ];
    const icons = {
        drop: { rows: dropPixels, colors: { o: '#333b3d', c: '#71a7b8', d: '#c6e7ed', s: '#4f7887' } },
        blood: { rows: dropPixels, colors: { o: '#3d3332', c: '#c8807a', d: '#f1beb1', s: '#985954' } },
        fire: {
            rows: [
                '......oo......', '.....occo.....', '.....occo.....', '....occco.....',
                '....occcco....', '...occccco....', '..ooccccccoo..', '.occccccccco..',
                '.occcccccccco.', 'occccyycccccco', 'occcyyyyccccco', 'occcyyyyycccso',
                'occcyyddyycsso', '.occydddysso..', '..ocyyyysoo...', '...ooooooo....'
            ],
            colors: { o: '#42342e', c: '#ce8058', y: '#e8b66c', d: '#ffdf9a', s: '#9e5d49' }
        }
    };
    const tacticalSprites = {
        clasp: ['....oooo....', '...occcco...', '..ocddddco..', '..oco..oco..', '..oco..oco..', '.oooooooooo.',
            '.occcccccco.', '.ocddooddco.', '.occcooccco.', '.occcocccco.', '.occcccccco.', '..oooooooo..'],
        forkMark: ['ooo......ooo', 'odco....ocdo', 'odcco..occdo', '.odccooccdo.', '..odccccdo..', '...oddddo...',
            '...occco....', '...occco....', '...occco....', '...occco....', '...odddo....', '...ooooo....'],
        chain: ['..oooooo....', '.ocddddco...', 'occcccccco..', 'occc..ccco..', 'occc..ccco..', '.occccocco..',
            '..occcoccco.', '..occc..ccco', '..occc..ccco', '..occcccccco', '...occcccco.', '....oooooo..'],
        step: ['............', '...cc..cc...', '...dd..dd...', '............', '............', '...cc..cc...',
            '...ss..ss...', '............', '............', '...cc..cc...', '...ss..ss...', '............'],
        crown: ['............', '.oo..oo..oo.', '.od..dd..do.', '.ococddcoco.', '.occcccccco.', '..occcccco..',
            '..occdccco..', '..occcccco..', '..occcccco..', '..oooooooo..', '..occcccco..', '..oooooooo..'],
        gate: ['..oooooooo..', '..oddddddo..', '..occoocco..', '..oco..oco..', '..oco..oco..', '..oco..oco..',
            '..oco..oco..', '..oco..oco..', '..oco..oco..', '..oco..oco..', '.oooo..oooo.', '............']
    };
    for(const [name, rows] of Object.entries(tacticalSprites))
        icons[name] = { rows, colors: { o: '#343936', c: 'currentColor', d: '#d3e2d9', s: '#566b61' } };
    icons.crown.colors = { o: '#4a4030', c: '#d5af74', d: '#f4d396' };

    function createIcon(document, name) {
        const art = icons[name], svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', `0 0 ${art.rows[0].length} ${art.rows.length}`);
        const paths = {};
        for(const [y, row] of art.rows.entries()) for(const [x, color] of [...row].entries()) {
            if(color === '.') continue;
            paths[color] = (paths[color] || '') + `M${x} ${y}h1v1h-1Z`;
        }
        for(const [color, d] of Object.entries(paths)) {
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('fill', art.colors[color]);
            path.setAttribute('d', d);
            svg.appendChild(path);
        }
        svg.style.shapeRendering = 'crispEdges';
        return svg;
    }

    return { icons, createIcon };
})();
