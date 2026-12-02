import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createEngineConfig, readEngineConfig } from '../appServer/backend/independentConfig.js';
import { normalizeEngineSettings } from '../appServer/backend/independentSettings.js';
import { formatMoveNotation } from '../app/assets/js/misc/moveNotation.js';
import { matchingVoices } from '../appServer/ui/js/speech.js';

const hash = 'a'.repeat(64);
const options = [
    { name: 'Skill', type: 'spin', defaultValue: '5', min: 0, max: 20 },
    { name: 'Style', type: 'combo', defaultValue: 'Normal', vars: ['Normal', 'Quiet'] },
    { name: 'Enabled', type: 'check', defaultValue: 'false' },
    { name: 'Text', type: 'string', defaultValue: '' }
];
const curve = { enabled: true, variable: 'pieceCount', interpolation: 'linear',
    points: [{ x: 0, y: 3 }, { x: 32, y: 12 }] };

test('engine configs round-trip defaults, curves and typed UCI values by SHA without exporting private paths or addresses', () => {
    const saved = normalizeEngineSettings({ depth: 17, book: 'private-book.bin', personality: 'private.pbin',
        webhookUrl: 'private-webhook', webhookAvatar: 'private-avatar', speechEnabled: true, speechVoice: 'Finnish',
        sendMoveHistory: true });
    const config = createEngineConfig(hash, saved, { depth: curve, 'uci:Skill': curve }, options,
        { Skill: 9, Style: 'Quiet', Enabled: true, Text: '001' });
    assert.ok(!JSON.stringify(config).includes('private'));
    const local = normalizeEngineSettings({ book: 'local.bin', webhookUrl: 'local-webhook' });
    const imported = readEngineConfig(JSON.parse(JSON.stringify(config)), hash, local, options);
    assert.equal(imported.settings.depth, 17);
    assert.equal(imported.settings.book, 'local.bin');
    assert.equal(imported.settings.webhookUrl, 'local-webhook');
    assert.equal(imported.settings.speechEnabled, true);
    assert.equal(imported.settings.sendMoveHistory, true);
    assert.equal(imported.curves.depth.points[1].y, 12);
    assert.deepEqual(imported.values, { Skill: 9, Style: 'Quiet', Enabled: true, Text: '001' });
    const reordered = structuredClone(config);
    reordered.engines[hash].settings.colors = Object.fromEntries(Object.entries(saved.colors).reverse());
    assert.doesNotThrow(() => readEngineConfig(reordered, hash, local, options));
});

test('config import rejects mismatched binaries, malformed settings, unsupported curves and unsafe UCI values', () => {
    const saved = normalizeEngineSettings();
    const config = createEngineConfig(hash, saved, { depth: curve }, options, {});
    assert.throws(() => readEngineConfig(config, 'b'.repeat(64), saved, options), /SHA-256/);
    for(const change of [
        entry => { entry.settings.depth = 0; },
        entry => { entry.settings.book = 'untrusted.bin'; },
        entry => { entry.curves.webhookUrl = curve; },
        entry => { entry.curves.depth.points = []; },
        entry => { entry.options.Skill = 21; },
        entry => { entry.options.Style = 'Unknown'; },
        entry => { entry.options.Text = 'value\nquit'; },
        entry => { entry.options.MultiPV = 99; },
        entry => { entry.options.Missing = 'unknown'; },
        entry => { entry.options.Enabled = 'true'; }
    ]) {
        const invalid = structuredClone(config);
        change(invalid.engines[hash]);
        assert.throws(() => readEngineConfig(invalid, hash, saved, options));
    }
});

test('CommonJS support never assigns a browser or userscript module export', async () => {
    const source = await readFile(new URL('../userscript-components/DynamicSettings.js', import.meta.url), 'utf8');
    const original = {};
    const browser = { window: {}, module: { exports: original } };
    runInNewContext(source, browser);
    assert.equal(browser.module.exports, original);
    const node = { module: { exports: {} } };
    runInNewContext(source, node);
    assert.equal(typeof node.module.exports.resolveValue, 'function');
    assert.doesNotThrow(() => runInNewContext(source, { window: {}, module: null }));
});

test('chess speech uses legal move names for captures, castling, promotion and checkmate', () => {
    const cases = [
        ['4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'e1', 'g1', '', /Castle kingside/],
        ['4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7', 'a8', 'q', /promotes to Queen/],
        ['7k/6pp/8/8/8/8/8/4K2R w - - 0 1', 'h1', 'h7', '', /Rook takes H 7/],
        ['7k/8/5KQ1/8/8/8/8/8 w - - 0 1', 'g6', 'g7', '', /Queen to G 7, checkmate/]
    ];
    for(const [fen, from, to, promotion, expected] of cases)
        assert.match(formatMoveNotation({ fen, player: [from, to], playerPromotion: promotion }, true, true), expected);
    const voices = [
        { name: 'English', lang: 'en-US', localService: true },
        { name: 'French', lang: 'fr-FR', localService: true },
        { name: 'Canadian', lang: 'fr-CA', localService: true }
    ];
    assert.deepEqual(matchingVoices(voices, 'fr-CA').map(voice => voice.name), ['Canadian', 'French']);
    assert.deepEqual(matchingVoices(voices, 'fi-FI'), []);
    assert.equal(matchingVoices([{ name: 'Tagalog', lang: 'tl-PH' }], 'fil-PH').length, 1);
    assert.equal(matchingVoices([{ name: 'Hebrew', lang: 'iw-IL' }], 'he-IL').length, 1);
});
