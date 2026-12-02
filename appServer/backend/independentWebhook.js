export function discordWebhookUrl(value) {
    let url;
    try { url = new URL(value); }
    catch { throw new Error('Enter a Discord webhook URL.'); }
    if(url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname)
        || url.port || url.username || url.password || url.hash
        || !/^\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(url.pathname))
        throw new Error('Enter a Discord webhook URL.');
    url.search = '';
    return url.href;
}

function boardText(fen) {
    const ranks = (fen || '').split(' ')[0].split('/');
    return ranks.map((rank, i) => `${ranks.length - i} ${rank.replace(/\d+/g, n => '.'.repeat(Math.min(69, Number(n)))).split('').join(' ')}`)
        .join('\n') + '\n  ' + Array.from({ length: ranks[0]?.replace(/\d+/g, n => '.'.repeat(Math.min(69, Number(n)))).length || 8 },
            (_, i) => String.fromCharCode(97 + i)).join(' ');
}

export function webhookPayload(settings, data) {
    if(typeof data.version !== 'string' || !data.version) throw new TypeError('App version is required.');
    const variables = { source: 'appServer', site: 'local', profile: 'independent', instanceId: 'independent',
        timestamp: new Date().toISOString(), ...data,
        rawUci: data.engineOutput || '',
        // Keep old templates gated by their saved consent, even though new templates need only {rawUci}.
        engineOutput: settings.webhookIncludeRawUci ? data.engineOutput || '' : '' };
    const content = settings.webhookMessageTemplate.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,
        (_, key) => Object.hasOwn(variables, key) ? String(variables[key] ?? '') : '');
    const embed = { title: `A.C.A.S v${data.version.split('.').slice(0, 2).join('.')}`.slice(0, 256),
        description: content.slice(0, 4096) || undefined, color: 0x4d4d4d,
        footer: { text: `${String(variables.engine || 'Engine').slice(0, 128)} | ${variables.timestamp}` } };
    if(settings.webhookIncludeBoard && data.fen) embed.fields = [
        { name: 'Recognized board (FEN, not a screen capture)', value: ('```\n' + boardText(data.fen) + '\n```').slice(0, 1024) }
    ];
    const payload = { username: 'A.C.A.S', allowed_mentions: { parse: [] }, embeds: [embed] };
    if(settings.webhookAvatar) {
        let url;
        try { url = new URL(settings.webhookAvatar); } catch { throw new Error('The webhook avatar must be an HTTPS URL.'); }
        if(url.protocol !== 'https:' || url.username || url.password) throw new Error('The webhook avatar must be an HTTPS URL.');
        payload.avatar_url = url.href;
    }
    return payload;
}

// One bounded, latest-event queue. Networking never blocks capture, search or drawing.
export class IndependentWebhook {
    constructor({ fetch: request = globalThis.fetch, report = message => console.warn(message), now = Date.now } = {}) {
        Object.assign(this, { request, report, now });
        this.pending = new Map();
        this.nextAt = 0;
        this.generation = 0;
    }

    enqueue(settings, data, isCurrent = () => true) {
        if(!settings.webhookEnabled || !settings.webhookUrl) return;
        this.pending.set(data.event, { settings, data, isCurrent });
        this.schedule();
    }

    schedule() {
        if(this.sending || this.timer || !this.pending.size) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            void this.flush();
        }, Math.max(0, this.nextAt - this.now()));
        this.timer.unref?.();
    }

    async flush() {
        const [key, event] = this.pending.entries().next().value || [];
        if(!event || this.sending) return;
        this.pending.delete(key);
        if(!event.isCurrent()) { this.schedule(); return; }
        this.sending = true;
        const generation = this.generation;
        this.controller = new AbortController();
        try {
            await this.send(event.settings, event.data, this.controller.signal);
        } catch(error) {
            if(!this.controller.signal.aborted) this.report(`Discord message failed: ${error.message}`);
        } finally {
            this.sending = false;
            if(generation === this.generation) this.nextAt = Math.max(this.nextAt, this.now() + event.settings.webhookInterval);
            this.schedule();
        }
    }

    async send(settings, data, signal) {
        const url = discordWebhookUrl(settings.webhookUrl);
        const body = JSON.stringify(webhookPayload(settings, data));
        const timeout = AbortSignal.timeout(10000);
        let response;
        try {
            response = await this.request(url, { method: 'POST', redirect: 'error',
                headers: { 'Content-Type': 'application/json' }, body,
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
            await response.body?.cancel();
        } catch {
            // Fetch errors can include the secret URL. Never log or display them.
            throw new Error('Discord could not be reached.');
        }
        if(response.status === 429) {
            const retry = Number(response.headers.get('retry-after'));
            this.nextAt = this.now() + (Number.isFinite(retry) && retry > 0 ? Math.min(retry * 1000, 3600000) : 60000);
        }
        if(!response.ok) throw new Error(`Discord returned HTTP ${response.status}.`);
        return true;
    }

    async test(settings, data) {
        if(this.sending || this.now() < this.nextAt) throw new Error('Please wait before sending another Discord message.');
        this.nextAt = this.now() + settings.webhookInterval;
        this.sending = true;
        this.controller = new AbortController();
        try { return await this.send(settings, data, this.controller.signal); }
        finally {
            this.sending = false;
            this.schedule();
        }
    }

    clear() {
        this.generation++;
        clearTimeout(this.timer);
        this.timer = null;
        this.pending.clear();
        this.controller?.abort();
    }
}
