import { createInstance } from '../instanceManager.js';
import { CaptureOverlay } from './overlay.js';
import { screenBoardText } from './translations.js';
import { screenVariant } from './wideMoves.js';

let sessionCount = 0;

class ScreenTransport {
    constructor(session) { this.session = session; this.commands = {}; }

    registerSendCommand(name) {
        this.commands[name] = async data => {
            if(this.closed) return false;
            switch(name) {
                case 'getBoardState': return this.session.state;
                case 'getFen': return this.session.state[5];
                case 'renderVisualsToSite': return this.session.overlay.render(data);
                case 'applyAssistanceConcealment':
                    this.session.overlay.concealed = Boolean(data);
                    this.session.overlay.publish();
                    return true;
                default: return true;
            }
        };
    }

    registerListener(id, handler) { this.receiver = handler; }
    kill() { this.closed = true; this.receiver = null; }

    get turnAssumed() {
        return this.session.reading?.state[4] === null;
    }
}

export class ScreenBoardSession {
    constructor(onClose) {
        this.onClose = onClose;
        this.overlay = new CaptureOverlay(this);
        this.timer = setInterval(() => {
            const entry = window.AcasInstances?.find(entry => entry.id === this.id);
            if(entry) entry.date = Date.now();
            if(this.instance?.instanceClosed) onClose('stopped');
            else this.ensureInstance();
        }, 1000);
        document.dispatchEvent(new CustomEvent('acas-screen-sessions-changed', { detail: ++sessionCount }));
    }

    reset() {
        this.overlay.reset();
        this.transport?.kill();
        this.instance?.close?.();
        this.instance = this.creating = this.state = this.dims = this.stateKey = this.reading = null;
    }

    close() {
        if(this.closed) return;
        this.closed = true;
        clearInterval(this.timer);
        this.reset();
        document.dispatchEvent(new CustomEvent('acas-screen-sessions-changed', { detail: --sessionCount }));
    }

    restart() {
        if(this.closed) return;
        const instance = this.instance;
        this.overlay.reset();
        this.transport?.kill();
        this.instance = this.creating = this.transport = null;
        instance?.close?.();
        this.ensureInstance();
    }

    ensureInstance() {
        if(this.closed || !this.state || this.instance || this.creating) return;
        this.id = `screen-${crypto.randomUUID()}`;
        const transport = this.transport = new ScreenTransport(this);
        const creating = this.creating = createInstance('Screenshare', this.id, screenVariant(this.reading.cols, this.reading.rows), transport)
            .then(instance => {
                if(this.creating === creating) this.creating = null;
                if(this.closed || transport.closed) { instance?.close?.(); return; }
                if(instance) this.instance = instance;
                else if(!this.warnedDeferred) {
                    this.warnedDeferred = true;
                    if(typeof toast !== 'undefined') toast.warning(screenBoardText('waitingEngine'));
                }
            }).catch(error => {
                console.error('[Screen board] Instance creation failed:', error);
                if(!this.closed && !transport.closed) this.onClose('instanceFailed');
            });
    }

    receive(data) {
        if(this.closed) return;
        if(data.type === 'state') {
            if(!screenVariant(data.cols, data.rows)) {
                this.reset();
                this.awaitingState = true;
                console.warn('[Screen board] Unsupported dimensions:', data.cols, data.rows);
                return;
            }
            this.awaitingState = false;
            const dims = `${data.cols}x${data.rows}`;
            if(this.dims && this.dims !== dims) this.reset();
            this.reading = data;
            if(data.state[4] === null) {
                // Without turn evidence the FEN's best guess is analysed right away, so a newly
                // seen board still gets suggestions.
                const state = data.state.slice(), fields = state[5].split(' ');
                state[4] = fields[1];
                data = { ...data, state };
            }
            const isNew = !this.state;
            const turned = !isNew && this.state[3] !== data.state[3];
            const positionChanged = !this.state || this.state[5] !== data.state[5]
                || this.state[3] !== data.state[3] || this.state[4] !== data.state[4];
            // Re-finding a board after a scroll or cover re-sends the same reading. Passing
            // it on would restart the engine and redraw every layer for nothing.
            const key = JSON.stringify([this.reading.state[4], ...data.state.filter((_, i) => i !== 1)]);
            if(!isNew && data.event !== 'new' && key === this.stateKey) return;
            this.stateKey = key;
            this.state = [...data.state];
            this.state[1] = this.revision = (this.revision || 0) + 1;
            this.dims = dims;
            if(positionChanged) this.overlay.advance();
            this.ensureInstance();
            if(turned && this.instance?.chessground) this.transport.receiver?.({
                command: 'updateBoardOrientation', data: this.state[3]
            });
            if(!isNew) this.transport?.receiver?.({
                command: data.event === 'new' ? 'newMatchStarted' : 'updateBoardFen', data: this.state
            });
        } else if(data.type === 'geometry' && !this.awaitingState) this.overlay.update(data.geometry);
        else if(data.type === 'lost') {
            if(data.unconfirmed) this.awaitingState = true;
            this.overlay.update(null);
        }
    }
}
