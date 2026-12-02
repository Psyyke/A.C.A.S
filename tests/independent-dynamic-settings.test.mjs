import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dynamicSettingDefinitions, normalizeEngineSettings } from '../appServer/backend/independentSettings.js';
import { dynamicCore, normalizeDynamicCurve, resolveDynamicSettings, resolveDynamicOption,
    dynamicOptionDefinition } from '../appServer/backend/independentDynamicSettings.js';

const curve = (points, extra = {}) => ({ enabled: true, variable: 'pieceCount', interpolation: 'linear',
    points: points.map(([x, y]) => ({ x, y })), ...extra });

test('sandboxed Electron graph loads development and packaged assets under the real CSP', { timeout: 30000 }, async t => {
    if(process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
        return t.skip('Electron requires a display server');
    const require = createRequire(new URL('../appServer/package.json', import.meta.url));
    let executable;
    try { executable = require('electron'); }
    catch { return t.skip('Electron is not installed'); }
    if(!existsSync(executable)) return t.skip('Electron binary is not installed');
    const profile = await mkdtemp(path.join(tmpdir(), 'acas dynamic electron '));
    const env = { ...process.env, ACAS_DYNAMIC_TEST_PROFILE: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(executable, [path.resolve('tests', 'fixtures', 'independent-dynamic-electron.mjs')],
        { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const timer = setTimeout(() => child.kill(), 25000);
    try {
        const code = await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', resolve);
        });
        assert.equal(code, 0, output);
        assert.match(output, /INDEPENDENT_DYNAMIC_ELECTRON_OK/);
    } finally {
        clearTimeout(timer);
        if(child.exitCode === null) child.kill();
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
});

test('packaged graph assets include every shared import, template, stylesheet and evaluator', async () => {
    const config = JSON.parse(await readFile(new URL('../appServer/package.json', import.meta.url), 'utf8')).build;
    const runtime = config.extraResources.find(entry => entry.to === 'acas').filter;
    const source = config.extraFiles.find(entry => entry.to === 'source').filter;
    const files = ['app/assets/js/gui/dynamicSettingsEditor.js', 'app/assets/js/dynamicSettingsCore.js',
        'app/assets/js/misc/moveNotation.js',
        'app/assets/js/gui/dynamicSettingsTemplate.js', 'app/assets/css/dynamicSettings.css',
        'assets/css/dynamic-setting-shortcuts.css'];
    const visited = new Set();
    for(let index = 0; index < files.length; index++) {
        const file = files[index];
        if(visited.has(file)) continue;
        visited.add(file);
        for(const list of [runtime, source])
            assert.ok(list.some(pattern => path.posix.matchesGlob(file, pattern)), `Packaging omits ${file}`);
        const url = new URL(`../${file}`, import.meta.url);
        const content = await readFile(url, 'utf8');
        if(!file.endsWith('.js')) continue;
        for(const match of content.matchAll(/from ['"](\.[^'"]+)['"]/g))
            files.push(new URL(match[1], url).pathname.slice(new URL('../', import.meta.url).pathname.length));
    }
    assert.ok(config.extraResources.some(entry => entry.to === 'userscript-components/DynamicSettings.js'));
    assert.ok(source.includes('userscript-components/DynamicSettings.js'));
});

test('native curves share interpolation, default boundaries and player-relative FEN context', () => {
    const saved = normalizeEngineSettings({ depth: 10 });
    const dynamic = normalizeDynamicCurve(curve([[10, 4], [30, 20]]), dynamicSettingDefinitions.depth);
    assert.equal(resolveDynamicSettings(saved, { depth: dynamic }, { pieceCount: 20 }).depth, 12);
    assert.equal(resolveDynamicSettings(saved, { depth: dynamic }, { pieceCount: 32 }).depth, 10);
    assert.equal(resolveDynamicSettings(saved, { depth: dynamic }, {}).depth, 10);
    assert.equal(saved.depth, 10);
    assert.equal(resolveDynamicSettings(saved, { depth: { ...dynamic, enabled: false } }, { pieceCount: 20 }).depth, 10);
    const context = dynamicCore.getContextFromFen('7k/8/8/8/8/8/P7/K7 w - - 0 42', 'b');
    assert.equal(context.pieceCount, 3);
    assert.equal(context.moveNumber, 42);
    assert.equal(context.materialBalance, -100);
    const smooth = normalizeDynamicCurve(curve([[0, 4], [32, 20]], { interpolation: 'smooth' }),
        dynamicSettingDefinitions.depth);
    for(let pieceCount = 0; pieceCount <= 32; pieceCount++)
        assert.equal(resolveDynamicSettings(saved, { depth: smooth }, { pieceCount }).depth,
            dynamicCore.resolveValue(10, smooth, { pieceCount }));
});

test('curve validation rejects malformed inputs and locks boolean and categorical interpolation', () => {
    for(const invalid of [
        curve([]), curve([[0, NaN]]), curve([[1.5, 2]]),
        curve([[0, 2]], { variable: '__proto__' }), curve([[0, 2]], { interpolation: 'script' }),
        curve(Array.from({ length: 129 }, (_, index) => [index, 2]))
    ]) assert.throws(() => normalizeDynamicCurve(invalid, dynamicSettingDefinitions.depth), /Invalid dynamic/);
    const boolean = normalizeDynamicCurve(curve([[0, 0], [32, 1]]), dynamicSettingDefinitions.renderEvalBar);
    assert.equal(boolean.interpolation, 'step');
    const categorical = normalizeDynamicCurve(curve([[0, 0], [32, 2]], { values: [null, 'standard', 'movetime'] }),
        dynamicSettingDefinitions.searchMode);
    assert.equal(categorical.interpolation, 'step');
    assert.equal(dynamicCore.resolveValue('infinite', categorical, { pieceCount: 0 }), 'infinite');
    assert.equal(dynamicCore.resolveValue('infinite', categorical, { pieceCount: 32 }), 'movetime');
    assert.throws(() => normalizeDynamicCurve({ ...categorical, values: ['injected'] },
        dynamicSettingDefinitions.searchMode), /Invalid dynamic choices/);
    assert.equal(dynamicSettingDefinitions.webhookEnabled, undefined);
    assert.equal(dynamicSettingDefinitions.book, undefined);
});

test('every supported setting resolves each variable with typed limits and restores only its own saved default', () => {
    const saved = normalizeEngineSettings();
    const original = structuredClone(saved);
    for(const [key, definition] of Object.entries(dynamicSettingDefinitions)) {
        const categorical = Boolean(definition.values);
        const min = categorical ? 1 : definition.type === 'boolean' ? 0 : definition.min;
        const max = categorical ? definition.values.length : definition.type === 'boolean' ? 1 : definition.max;
        const first = categorical ? definition.values[0] : definition.type === 'boolean' ? false : min;
        const last = categorical ? definition.values.at(-1) : definition.type === 'boolean' ? true : max;
        for(const variable of Object.keys(dynamicCore.variables)) for(const interpolation of ['step', 'linear', 'smooth']) {
            const label = `${key} / ${variable} / ${interpolation}`;
            const dynamic = normalizeDynamicCurve(curve([[10, min], [20, max]], {
                variable, interpolation, ...(categorical ? { values: [null, ...definition.values] } : {})
            }), definition);
            assert.equal(resolveDynamicSettings(saved, { [key]: dynamic }, { [variable]: 10 })[key], first, label);
            assert.equal(resolveDynamicSettings(saved, { [key]: dynamic }, { [variable]: 20 })[key], last, label);
            for(const context of [{}, { [variable]: null }, { [variable]: 9 }, { [variable]: 21 }])
                assert.deepEqual(resolveDynamicSettings(saved, { [key]: dynamic }, context), saved, `${label} default`);
            assert.deepEqual(resolveDynamicSettings(saved, { [key]: { ...dynamic, enabled: false } }, { [variable]: 20 }),
                saved, `${label} disabled`);
            const result = resolveDynamicSettings(saved, { [key]: dynamic }, { [variable]: 15 });
            assert.equal(result[key], interpolation === 'step' || definition.type === 'boolean' || categorical
                ? first : Math.round((min + max) / 2), `${label} interpolation`);
            assert.deepEqual({ ...result, [key]: saved[key] }, saved, `${label} must not change another setting`);
            if(categorical) {
                const fallback = normalizeDynamicCurve(curve([[10, 0], [20, 0]], {
                    variable, values: [null, ...definition.values]
                }), definition);
                assert.deepEqual(resolveDynamicSettings(saved, { [key]: fallback }, { [variable]: 15 }), saved,
                    `${label} explicit saved default`);
            }
        }
    }
    assert.deepEqual(saved, original, 'effective values must never overwrite saved defaults');
});

test('dynamic UCI choices preserve exact strings and respect advertised option constraints', () => {
    const text = { name: 'Network', type: 'string', defaultValue: '' };
    const dynamic = normalizeDynamicCurve(curve([[0, 1], [32, 2]], { values: [null, '', 'value 001'] }),
        dynamicOptionDefinition(text));
    assert.equal(resolveDynamicOption(text, 'saved', dynamic, { pieceCount: 32 }), 'value 001');
    assert.equal(resolveDynamicOption(text, 'saved', dynamic, { pieceCount: 0 }), '');
    assert.equal(resolveDynamicOption(text, 'saved', dynamic, {}), 'saved');
    assert.throws(() => normalizeDynamicCurve({ ...dynamic, values: ['one\nsetoption name Hash value 999'] },
        dynamicOptionDefinition(text)), /Invalid dynamic choices/);
    const spin = { name: 'Skill Level', type: 'spin', defaultValue: '5', min: 0, max: 20 };
    const bounded = normalizeDynamicCurve(curve([[0, -100], [32, 100]]), dynamicOptionDefinition(spin));
    assert.equal(resolveDynamicOption(spin, 5, bounded, { pieceCount: 32 }), 20);
    assert.equal(resolveDynamicOption(spin, 5, bounded, { pieceCount: 0 }), 0);
    for(const option of [{ name: 'Clear', type: 'button' }, { ...spin, name: 'MultiPV' },
        { name: 'Unknown', type: 'spin' }])
        assert.equal(dynamicOptionDefinition(option), null);
});
