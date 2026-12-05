import { computeArrowScale, moveArrowConfig } from '../misc/arrowStyle.js';
import { lineEvaluation } from '../misc/evaluation.js';
import FutureEval from './futureEval.js';

// Shallow scores still swing a lot, so wait for a little depth before trusting them.
const EVAL_DEPTH = 10;
const ALTERNATIVE_DEPTH = 12;
const ALTERNATIVE_COLOR = '#ffffff';
// How long the old picks wait, dimmed, for the next position's hints before the bar hides.
const STALE_MS = 2000;

const icons = {
    previous: '<path d="m15 6-6 6 6 6"/>',
    next: '<path d="m9 6 6 6-6 6"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>'
};

function text(key, fallback) {
    return (typeof TRANS_OBJ !== 'undefined' ? TRANS_OBJ?.futureLine?.[key] : null) ?? fallback;
}

function isTyping(target) {
    return target?.closest?.('input, textarea, select, [role="slider"], [role="separator"], [contenteditable=""], [contenteditable="true"]');
}

const isSquare = square => /^[a-z]\d+$/.test(square ?? '');

// Lets the user pick a suggestion and step through the line the engine expects after it.
export default class FutureLine {
    constructor(instance) {
        this.instance = instance;
        this.lines = [];
        this.engine = new FutureEval(fen => {
            if(this.active && this.frames[this.index]?.fen === fen) this.render();
        });
        this.positionChanged = event => {
            if(event.detail.instance !== instance || instance.currentFen === this.rootFen) return;
            // The bar stays put so it doesn't flash between moves, and hides if the new position brings no hints.
            if(this.active || !this.actions) return this.clear();
            this.stale = true;
            this.actions.classList.add('future-line-stale');
            clearTimeout(this.staleTimer);
            this.staleTimer = setTimeout(() => this.clear(), STALE_MS);
        };
        this.translate = () => this.actions && this.render();
        this.keydown = event => {
            const focusedInstance = event.target?.closest?.('.acas-instance');
            if(!this.actions?.isConnected || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
                || isTyping(event.target) || focusedInstance && focusedInstance !== instance.instanceElem
                || document.querySelector('dialog[open]')) return;
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if(step) this.step(step);
            else if(event.key === 'Escape' && this.active) this.close();
            else return;
            event.preventDefault();
        };
        document.addEventListener('acas-board-position', this.positionChanged);
        document.addEventListener('acas-translations-updated', this.translate);
        document.addEventListener('keydown', this.keydown);
    }

    update(lines, profile, count, colors = {}) {
        if(this.active) return;
        if(count <= 3 || !lines.length || typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE) {
            if(this.profile === profile) this.clear();
            return;
        }
        const host = this.instance.instanceElem?.querySelector('.chessboard-components > .chessground-x');
        if(!host) return;
        const reuse = this.actions && this.profile === profile && this.host === host
            && (this.stale || this.rootFen === this.instance.currentFen);
        if(reuse && this.stale) {
            this.unstale();
            this.rootFen = this.instance.currentFen;
            this.selected = 0;
            this.actions.querySelector('.future-line-body').scrollLeft = 0;
        } else if(!reuse) {
            this.clear();
            this.profile = profile;
            this.rootFen = this.instance.currentFen;
            this.host = host;
            this.createActions();
        }
        this.lines = lines;
        this.colors = colors;
        this.selected = Math.min(this.selected ?? 0, lines.length - 1);
        this.render();
    }

    createActions() {
        const actions = this.actions = document.createElement('div');
        actions.className = 'future-line-actions';
        actions.setAttribute('role', 'group');
        const button = (attribute, icon) => `<button type="button" ${attribute}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`;
        actions.innerHTML = `${button('data-step="-1"', icons.previous)}
            <div class="future-line-body" role="status" aria-live="polite"></div>
            ${button('data-step="1"', icons.next)}${button('data-close', icons.close)}`;
        actions.querySelectorAll('[data-step]').forEach(element =>
            element.addEventListener('click', () => this.step(Number(element.dataset.step))));
        actions.querySelector('[data-close]').addEventListener('click', () => this.close());
        actions.addEventListener('click', event => {
            const pick = event.target.closest('[data-line]');
            if(pick) this.explore(Number(pick.dataset.line));
        });
        const body = actions.querySelector('.future-line-body');
        // A mouse wheel scrolls the picks sideways when they overflow.
        body.addEventListener('wheel', event => {
            if(body.scrollWidth <= body.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
            body.scrollLeft += event.deltaY;
            event.preventDefault();
        }, { passive: false });
        for(const type of ['pointerdown', 'click']) actions.addEventListener(type, event => event.stopPropagation());
        this.host.parentElement.appendChild(actions);
    }

    get frames() {
        const line = this.lines[this.selected];
        return line ? [{ fen: line.move.fen }, ...line.frames] : [];
    }

    lineColor(line) {
        return this.colors.styles?.get(line.move.playerUci)?.color
            ?? (line.rank === 0 ? this.colors.player : this.colors.secondary ?? this.colors.player);
    }

    lineScale(line) {
        const style = this.colors.styles?.get(line.move.playerUci);
        return style ? computeArrowScale(style.rank, style.total)
            : computeArrowScale(line.rank ?? 0, line.total ?? this.lines.length);
    }

    evaluation(line, plies = 0) {
        return lineEvaluation(line.move.cp, line.move.mate, line.move.fen?.split(' ')[1], plies);
    }

    // Steps along the line get their own Stockfish score, and the line's root score until it is deep enough.
    evaluationAt(index) {
        const fen = this.frames[index]?.fen;
        const result = index > 0 ? this.engine.get(fen) : null;
        return result?.depth >= EVAL_DEPTH ? lineEvaluation(result.cp, result.mate, fen.split(' ')[1])
            : this.evaluation(this.lines[this.selected], index);
    }

    // The bar follows the viewed line and goes back to the live score on close.
    showEvaluation(evaluation) {
        const fill = this.instance.instanceElem?.querySelector('.eval-fill');
        if(!fill) return;
        const live = this.instance.Interface?.evaluationData;
        const value = evaluation?.whiteAdvantage ?? (Number.isFinite(live?.eval) ? live.eval : 0.5);
        fill.style.height = `${value * 100}%`;
        fill.parentElement.title = evaluation?.text ?? live?.text ?? '';
    }

    explore(lineIndex) {
        if(this.stale) return;
        this.selected = lineIndex;
        this.index = 1;
        this.active = true;
        this.render();
    }

    step(delta) {
        if(!this.lines.length) return;
        if(!this.active) {
            if(delta > 0) this.explore(this.selected ?? 0);
            return;
        }
        this.index = Math.max(0, Math.min(this.frames.length - 1, this.index + delta));
        this.render();
    }

    render() {
        if(!this.actions) return;
        const frames = this.frames;
        const atStart = !this.active || this.index === 0;
        this.actions.setAttribute('aria-label', text('title', 'Future moves'));
        const body = this.actions.querySelector('.future-line-body');
        const scroll = body.scrollLeft;
        body.replaceChildren();
        if(atStart) {
            body.title = text('pick', 'Pick a move to explore');
            this.lines.forEach((line, lineIndex) => {
                const pick = document.createElement('button');
                pick.type = 'button';
                pick.className = 'future-line-pick';
                pick.dataset.line = lineIndex;
                pick.textContent = line.frames[0]?.san ?? '';
                const score = this.evaluation(line)?.text;
                if(score) {
                    const small = document.createElement('small');
                    small.textContent = score;
                    pick.appendChild(small);
                }
                pick.style.setProperty('--move-color', this.lineColor(line));
                pick.setAttribute('aria-pressed', String(this.active && lineIndex === this.selected));
                body.appendChild(pick);
            });
            // Engine updates redraw the picks, so keep the user's scroll spot.
            body.scrollLeft = scroll;
        } else {
            const label = document.createElement('span');
            label.className = 'future-line-caption';
            const score = this.evaluationAt(this.index)?.text;
            label.textContent = `${this.index}/${frames.length - 1}: ${frames[this.index].san}${score ? ` (${score})` : ''}`;
            body.title = label.textContent;
            body.appendChild(label);
        }
        const labels = { '-1': ['previous', 'Previous move'], 1: ['next', 'Next move'] };
        for(const [step, [key, fallback]] of Object.entries(labels)) {
            const element = this.actions.querySelector(`[data-step="${step}"]`);
            element.setAttribute('aria-label', text(key, fallback));
            element.title = text(key, fallback);
            element.disabled = step < 0 ? atStart : this.index === frames.length - 1;
        }
        const close = this.actions.querySelector('[data-close]');
        close.setAttribute('aria-label', text('close', 'Close line and return to live board'));
        close.title = close.getAttribute('aria-label');
        close.hidden = !this.active;
        if(this.active) this.renderBoard(frames);
    }

    renderBoard(frames) {
        const orientation = this.instance.BoardDrawer?.orientation || 'w';
        const { width = 8, height = 8 } = this.instance.boardDimensions ?? {};
        if(!this.board) {
            this.element = document.createElement('div');
            this.element.className = 'future-line-board chessground-x';
            this.host.appendChild(this.element);
            for(const type of ['pointerdown', 'click']) this.element.addEventListener(type, event => event.stopPropagation());
            this.board = window.ChessgroundX(this.element, {
                fen: frames[0].fen, dimensions: { width, height },
                selectable: { enabled: false }, draggable: { enabled: false },
                drawable: { enabled: false }, animation: { enabled: false }, viewOnly: true
            });
            this.drawer = new UniversalBoardDrawer(this.element, { boardDimensions: [width, height],
                parentElem: document.querySelector('#board-drawings') || document.body, zIndex: 501, prepend: true });
            this.liveOverlay = this.instance.BoardDrawer?.boardContainerElem;
            this.liveOverlay?.classList.add('future-line-live-overlay');
        }
        const frame = frames[this.index];
        if(this.index > 0 && !frame.san?.endsWith('#')) this.engine.analyse(frame.fen);
        this.showEvaluation(this.evaluationAt(this.index));
        this.board.set({ fen: frame.fen, orientation: orientation === 'b' ? 'black' : 'white', lastMove: frame.lastMove });
        this.drawer.setOrientation(orientation);
        this.drawer.removeAllExistingShapes();
        const { opacity = 0.9, opponent } = this.colors;
        const arrow = (move, type, color, line) => {
            if(!isSquare(move?.[0]) || !isSquare(move?.[1]) || move[0] === move[1]) return;
            this.drawer.createShape('arrow', [move[0], move[1]],
                moveArrowConfig(type, color, opacity, this.lineScale(line)));
        };
        // The start shows every suggestion like the live board does, and later steps hint the next move.
        if(this.index === 0) {
            [...this.lines].reverse().forEach(line => arrow(line.frames[0]?.lastMove, 'best', this.lineColor(line), line));
            return;
        }
        const line = this.lines[this.selected];
        // Frame 1 is our suggested move, so odd frames belong to us.
        const nextIsOurs = (this.index + 1) % 2 === 1;
        const expected = frames[this.index + 1]?.lastMove;
        // Stockfish's own pick shows up as a white ghost when it disagrees with the line.
        const result = this.engine.get(frame.fen);
        if(expected && result?.depth >= ALTERNATIVE_DEPTH && result.best.slice(0, 4) !== expected.join(''))
            arrow([result.best.slice(0, 2), result.best.slice(2, 4)], 'futureTinted', ALTERNATIVE_COLOR, line);
        arrow(expected, 'futureTinted', nextIsOurs ? this.lineColor(line) : opponent, line);
    }

    // Closing the line goes back to the live board and its picks.
    close() {
        this.removeBoard();
        this.active = false;
        this.index = 0;
        this.render();
    }

    removeBoard() {
        if(this.board) this.showEvaluation(null);
        this.engine.close();
        this.drawer?.terminate();
        this.drawer = null;
        this.board?.destroy();
        this.board = null;
        this.element?.remove();
        this.element = null;
        this.liveOverlay?.classList.remove('future-line-live-overlay');
        this.liveOverlay = null;
    }

    unstale() {
        clearTimeout(this.staleTimer);
        this.stale = false;
        this.actions?.classList.remove('future-line-stale');
    }

    clear(profile) {
        if(profile && this.profile !== profile) return;
        this.unstale();
        this.removeBoard();
        this.actions?.remove();
        this.actions = null;
        this.active = false;
        this.profile = null;
        this.lines = [];
        this.selected = 0;
        this.index = 0;
    }
    destroy() {
        this.clear();
        document.removeEventListener('acas-board-position', this.positionChanged);
        document.removeEventListener('acas-translations-updated', this.translate);
        document.removeEventListener('keydown', this.keydown);
    }
}
