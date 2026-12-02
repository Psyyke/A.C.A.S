import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { IndependentWebhook, discordWebhookUrl, webhookPayload } from '../appServer/backend/independentWebhook.js';
import { normalizeEngineSettings } from '../appServer/backend/independentSettings.js';

const settings = normalizeEngineSettings({ webhookEnabled: true,
    webhookUrl: 'https://discord.com/api/webhooks/123456/fixture-token',
    webhookMessageTemplate: '{source} {event} {engine} {bestMove} {engineOutput} {turnAssumed} {unknown}',
    webhookInterval: 1000 });
const data = { source: 'appServer', event: 'analysis', engine: 'fixture', bestMove: 'e2e4',
    version: '1.2.3', fen: '7k/8/8/8/8/8/8/K7 w - - 0 1', engineOutput: 'bestmove e2e4', turnAssumed: true };
const ok = { ok: true, status: 204 };

test('Discord messages validate exact destinations and never enable mentions or raw output implicitly', () => {
    for(const url of ['http://discord.com/api/webhooks/1/x', 'https://discord.com.evil.test/api/webhooks/1/x',
        'https://discord.com@localhost/api/webhooks/1/x', 'https://discord.com/api/webhooks/', 'file:///secret'])
        assert.throws(() => discordWebhookUrl(url));
    assert.equal(discordWebhookUrl(settings.webhookUrl + '?wait=true'), settings.webhookUrl);
    const payload = webhookPayload({ ...settings, webhookIncludeBoard: true }, data);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.equal(payload.embeds[0].title, 'A.C.A.S v1.2');
    assert.equal(webhookPayload({ ...settings, webhookMessageTemplate: '{version}' }, data).embeds[0].description, '1.2.3');
    assert.equal(payload.embeds[0].color, 0x4d4d4d);
    assert.equal(payload.embeds[0].description, 'appServer analysis fixture e2e4  true ');
    assert.match(payload.embeds[0].fields[0].value, /8 .*k/);
    assert.match(payload.embeds[0].fields[0].name, /not a screen capture/);
    assert.match(webhookPayload({ ...settings, webhookIncludeRawUci: true }, data).embeds[0].description, /bestmove e2e4/);
    assert.throws(() => webhookPayload({ ...settings, webhookAvatar: 'javascript:alert(1)' }, data));
    assert.equal(webhookPayload({ ...settings, webhookMessageTemplate: 'x'.repeat(5000) }, data).embeds[0].description.length, 4096);
});

test('raw UCI is included by template variable while legacy templates retain their privacy setting', () => {
    const raw = 'info depth 10 score cp 15 pv e2e4\nbestmove e2e4';
    const analysis = { ...data, engineOutput: raw };
    const render = (template, include) => webhookPayload({ ...settings, webhookMessageTemplate: template,
        webhookIncludeRawUci: include }, analysis).embeds[0].description;
    assert.equal(render('{rawUci}', false), raw);
    assert.equal(render('{engineOutput}', false), undefined);
    assert.equal(render('{engineOutput}', true), raw);
    assert.equal(render('move {bestMove}', true), 'move e2e4');
    assert.equal(webhookPayload({ ...settings, webhookMessageTemplate: '{rawUci}' },
        { event: 'test', version: '1.2.3' }).embeds[0].description, undefined);
});

test('disabled and stale events never send, while queued bullet results coalesce to the latest position', async () => {
    const sent = [], reports = [];
    const webhook = new IndependentWebhook({ fetch: async (_url, request) => { sent.push(JSON.parse(request.body)); return ok; },
        report: message => reports.push(message) });
    try {
        webhook.enqueue({ ...settings, webhookEnabled: false }, data);
        webhook.enqueue({ ...settings, webhookUrl: '' }, data);
        await sleep(5);
        assert.equal(sent.length, 0);
        webhook.enqueue(settings, data, () => false);
        await sleep(5);
        assert.equal(sent.length, 0);
        webhook.enqueue(settings, data);
        webhook.enqueue(settings, { ...data, bestMove: 'd2d4' });
        await sleep(10);
        assert.equal(sent.length, 1);
        assert.match(sent[0].embeds[0].description, /d2d4/);
        webhook.enqueue(settings, data);
        assert.equal(webhook.pending.size, 1);
        webhook.clear();
        await sleep(5);
        assert.equal(sent.length, 1);
        assert.deepEqual(reports, []);
    } finally { webhook.clear(); }
});

test('network failures are explicit and redacted, rate limits back off, and test sends are throttled', async () => {
    let now = 0;
    const webhook = new IndependentWebhook({ now: () => now,
        fetch: async () => { throw new Error(settings.webhookUrl); } });
    await assert.rejects(webhook.send(settings, data), error =>
        /could not be reached/.test(error.message) && !error.message.includes('fixture-token'));
    webhook.request = async () => ({ status: 429, ok: false, headers: new Headers({ 'retry-after': '12' }) });
    await assert.rejects(webhook.send(settings, data), /429/);
    assert.equal(webhook.nextAt, 12000);
    webhook.request = async () => ok;
    await assert.rejects(webhook.test(settings, data), /wait/);
    now = 13000;
    assert.equal(await webhook.test(settings, data), true);
    await assert.rejects(webhook.test(settings, data), /wait/);
    webhook.clear();
});
