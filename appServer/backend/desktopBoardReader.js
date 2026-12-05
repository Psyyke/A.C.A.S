import { randomUUID } from 'node:crypto';

export class DesktopBoardReader {
    constructor({ capture, send, authorize = async () => false, unsupported = null, onActive = () => {}, excludeBounds = () => null,
        now = Date.now, interval = 1000 / 60, onInputChange = () => {}, getGesture = () => null, confirmDrop = () => {} }) {
        Object.assign(this, { capture, send, authorize, unsupported, onActive, excludeBounds, now, interval, onInputChange, getGesture, confirmDrop });
    }

    control(client, message) {
        if(typeof message?.enabled !== 'boolean') {
            this.send(client, 'screenBoardStatus', { active: false, error: 'Invalid screen reader control.' });
            return;
        }
        if(!message.enabled) {
            if(this.run?.client === client || this.pending?.client === client) this.stop();
            this.send(client, 'screenBoardStatus', { active: false });
            return;
        }
        if(this.run?.client.readyState > 1) this.stop();
        if(this.pending?.client.readyState > 1) this.stop();
        const owner = this.run?.client || this.pending?.client;
        if(this.unsupported || owner && owner !== client) {
            this.send(client, 'screenBoardStatus', { active: false,
                error: this.unsupported || 'The screen reader is already in use by another GUI.' });
            return;
        }
        let exclusion;
        try {
            exclusion = message.exclusion == null ? null : this.excludeBounds(message.exclusion);
            if(exclusion && message.exclusionSoft === true) exclusion = { ...exclusion, soft: true };
        }
        catch(error) {
            this.send(client, 'screenBoardStatus', { active: Boolean(this.run), error: error.message });
            return;
        }
        if(this.run) {
            this.run.exclusion = exclusion;
            if(message.rescan === true) this.rescan(client);
            return;
        }
        if(this.pending) {
            this.pending.exclusion = exclusion;
            if(message.rescan === true) this.rescan(client);
            return;
        }
        const pending = this.pending = { client, exclusion, revision: message.rescan === true ? 1 : 0,
            controller: new AbortController() };
        void this.start(pending);
    }

    async start(pending) {
        try {
            const approved = await this.authorize(pending.client, pending.controller.signal);
            if(this.pending !== pending) return;
            if(approved !== true || pending.client.readyState > 1) {
                this.pending = null;
                this.send(pending.client, 'screenBoardStatus', { active: false,
                    error: 'Desktop screen reading was not approved in the local server.' });
                return;
            }
            const run = this.run = { client: pending.client, id: randomUUID(), revision: pending.revision,
                locked: false, exclusion: pending.exclusion };
            this.onActive(true);
            this.pending = null;
            this.send(run.client, 'screenBoardStatus', { active: true, locked: false });
            this.tick(run);
        } catch(error) {
            if(this.pending !== pending) return;
            this.stop();
            this.send(pending.client, 'screenBoardStatus', { active: false,
                error: `Cannot approve desktop screen reading: ${error.message}` });
        }
    }

    // Keep approval and the capture session, but fence every outstanding reading.
    // Only the owning GUI may invalidate its board; this never starts a new session.
    rescan(client) {
        const previous = this.run;
        if(!previous) {
            if(!this.pending || this.pending.client !== client || client.readyState > 1) return false;
            this.pending.revision++;
            return true;
        }
        if(previous.client !== client || client.readyState > 1) return false;
        clearTimeout(this.timer);
        const run = this.run = { client, id: previous.id, revision: (previous.revision || 0) + 1,
            exclusion: previous.exclusion, locked: false };
        this.send(client, 'screenBoardEvent', { type: 'lost' });
        this.send(client, 'screenBoardStatus', { active: true, locked: false });
        this.onInputChange();
        void this.tick(run);
        return true;
    }

    async tick(run) {
        const started = this.now();
        try {
            const id = run.revision ? { id: run.id, revision: run.revision } : run.id;
            const result = await this.capture(id, run.exclusion, this.getGesture(run.client) || run.blockedDrop);
            if(this.run !== run) return;
            if(!result?.reader) throw new Error('The desktop capture renderer did not return a board reading.');
            const { events, bounds, locked, readerId } = result.reader;
            run.bounds = bounds;
            run.readerId = readerId;
            run.updated = this.now();
            const drop = run.blockedDrop;
            if(drop && result.reader.confirmedDrop === drop.dropId && readerId === drop.readerId) {
                this.confirmDrop(run.client, drop);
                run.blockedDrop = null;
            }
            for(const event of events) {
                if(event.type === 'state') {
                    run.stateEvent = event;
                    if(drop && (readerId !== drop.readerId || event.state[5] !== drop.positionId || event.state[3] !== drop.orientation))
                        run.blockedDrop = null;
                }
                else if(event.type === 'lost' && !event.held) run.stateEvent = null;
                this.send(run.client, 'screenBoardEvent', event);
            }
            if(run.locked !== locked || run.recovering) {
                run.locked = locked;
                run.recovering = false;
                this.send(run.client, 'screenBoardStatus', { active: true, locked });
                this.onInputChange();
            }
            run.failures = 0;
            const delay = Math.max(0, this.interval - (this.now() - started));
            const retry = result.reader.retryIn;
            this.timer = setTimeout(() => this.tick(run), Number.isFinite(retry)
                ? (result.reader.hunting ? Math.max(delay, retry) : Math.min(delay, retry)) : delay);
            this.timer.unref?.();
        } catch(error) {
            if(this.run !== run) return;
            // Display changes, sleep and renderer restarts recover on their own. Only a
            // missing permission or a closed host needs the user, so keep looking otherwise.
            if(!['screenPermission', 'captureClosed'].includes(error.screenBoardCode)) {
                if(run.bounds || run.locked) this.send(run.client, 'screenBoardEvent', { type: 'lost' });
                run.bounds = run.readerId = null;
                run.locked = false;
                run.recovering = true;
                this.onInputChange();
                run.failures = (run.failures || 0) + 1;
                this.send(run.client, 'screenBoardStatus', { active: true, locked: false, error: error.message });
                this.timer = setTimeout(() => this.tick(run), Math.min(5000, 500 * 2 ** Math.min(4, run.failures - 1)));
                this.timer.unref?.();
                return;
            }
            this.send(run.client, 'screenBoardStatus', { active: false, error: error.message,
                errorCode: error.screenBoardCode });
            this.stop();
        }
    }

    boundsFor(client, geometry) {
        const run = this.run;
        return run?.client === client && run.readerId === geometry.readerId && this.now() - run.updated < 2500
            ? run.bounds : null;
    }

    inputTarget() {
        const run = this.run, event = run?.stateEvent;
        if(!run?.locked || !event || !run.bounds || run.client.readyState !== 1 || this.now() - run.updated >= 2500) return null;
        return { id: run, client: run.client, readerId: run.readerId, positionId: event.state[5], bounds: run.bounds,
            dimensions: [event.cols, event.rows], orientation: event.state[3] };
    }

    disconnect(client) {
        if(this.run?.client === client || this.pending?.client === client) this.stop();
    }

    stop() {
        clearTimeout(this.timer);
        this.pending?.controller.abort();
        this.pending = null;
        if(!this.run) return;
        this.run = null;
        this.onActive(false);
        this.onInputChange();
    }
}
