import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PenaSetup, chooseRuntime, chooseRecommendedDesktopModel, PENA_RELEASE, QWEN3_4B_2507_MODEL, PENA_LORA_PRESETS } from '../appServer/backend/aiSetup.js';
import { attachAIClient, AI_DEFAULTS, buildLlamaArgs, normalizeAISettings } from '../appServer/backend/nativeAI.js';
import { isOpenEndedConversationQuestion, buildOpenEndedMentorPrompt } from '../app/assets/engines/pena-v2/human-voice-composer.js';

const bytes = text => Buffer.from(text);
const sha = data => createHash('sha256').update(data).digest('hex');
const runtimeZip = bytes('runtime-archive');
const modelData = bytes('model-weights-0123456789');
const release = {
    runtimeTag: 'b1',
    builds: { 'win32-x64-vulkan': { backend: 'vulkan', files: [
        { name: 'runtime.zip', url: 'https://example.test/runtime.zip', bytes: runtimeZip.length, sha256: sha(runtimeZip) }] } },
    model: { name: 'pena.gguf', url: 'https://example.test/pena.gguf', bytes: modelData.length, sha256: sha(modelData) },
    lora: null
};
const files = { 'https://example.test/runtime.zip': runtimeZip, 'https://example.test/pena.gguf': modelData };

class FakeHost extends EventEmitter {
    constructor() { super(); this.state = 'offline'; this.starts = []; }
    status() { return { state: this.state, model: this.state === 'ready' ? 'pena.gguf' : null, error: null }; }
    async start(settings) { this.starts.push(settings); this.state = 'ready'; this.emit('status', this.status()); return this.status(); }
    async stop() { this.state = 'offline'; return this.status(); }
}

async function makeSetup(t, overrides = {}) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pena-setup-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const host = new FakeHost(), toasts = [], requests = [];
    let autoStart = false;
    const setup = new PenaSetup({
        host, release, platform: 'win32', arch: 'x64', detectNvidia: async () => 0, progressInterval: 0,
        notify: (type, text) => toasts.push({ type, text }),
        fetchFile: async (url, { headers }) => {
            requests.push({ url, range: headers.Range || null });
            const data = files[url];
            const offset = Number(/bytes=(\d+)-/.exec(headers.Range || '')?.[1] || 0);
            return new Response(data.subarray(offset), { status: offset ? 206 : 200 });
        },
        extract: async (_archive, target) => writeFile(path.join(target, 'llama-server.exe'), 'exe'),
        ...overrides
    });
    await setup.configure({ root, getSettings: () => ({ backend: 'auto', context: 8192 }), setAutoStart: value => { autoStart = value; } });
    return { setup, host, root, toasts, requests, autoStart: () => autoStart };
}

test('one run downloads, resumes partial files, verifies, unpacks and starts Pena', async t => {
    const { setup, host, root, toasts, requests, autoStart } = await makeSetup(t);
    await mkdir(path.join(root, 'downloads'), { recursive: true });
    await writeFile(path.join(root, 'downloads', 'pena.gguf.part'), modelData.subarray(0, 10));

    const status = await setup.run();
    assert.equal(status.state, 'ready');
    assert.equal(status.setup.installed, true);
    assert.deepEqual(requests.map(request => request.range), [null, 'bytes=10-']);
    assert.deepEqual(await readFile(path.join(root, 'models', 'pena.gguf')), modelData);
    assert.equal(host.starts[0].executablePath, path.join(root, 'runtime', 'b1-win32-x64-vulkan', 'llama-server.exe'));
    assert.equal(host.starts[0].backend, 'vulkan');
    assert.equal(autoStart(), true);
    assert.match(toasts.at(-1).text, /ready/);
    await assert.rejects(stat(path.join(root, 'downloads', 'runtime.zip.part')));

    // Already installed, so a relaunch only starts the server.
    await host.stop();
    await setup.run({ allowDownload: false });
    assert.equal(requests.length, 2);
    assert.equal(host.starts.length, 2);
});

test('bad checksums and low disk space are reported as toasts without starting', async t => {
    const { setup, host, root, toasts } = await makeSetup(t, {
        fetchFile: async () => new Response(bytes('x'.repeat(runtimeZip.length)))
    });
    const status = await setup.run();
    assert.match(status.setup.error, /failed its checksum/);
    assert.equal(toasts.at(-1).type, 'error');
    assert.equal(host.starts.length, 0);
    await assert.rejects(stat(path.join(root, 'downloads', 'runtime.zip.part')));

    const full = await makeSetup(t, { freeSpace: async () => 1000 });
    assert.match((await full.setup.run()).setup.error, /free disk space/);
});

test('launch never downloads and the web GUI can only trigger the pinned setup', async t => {
    const { setup, host, requests } = await makeSetup(t);
    assert.equal((await setup.run({ allowDownload: false })).setup.installed, false);
    assert.equal(requests.length, 0);

    const socket = { readyState: 1, messages: [], send(text) { this.messages.push(JSON.parse(text)); }, on() {}, once() {} };
    const handle = attachAIClient(socket, host, setup);
    await handle({ action: 'setup', requestId: 'a' });
    assert.equal(socket.messages.find(message => message.requestId === 'a').setup.busy, true);
    await setup.task;
    assert.equal(host.state, 'ready');
    assert.equal(host.starts[0].executablePath.includes('runtime'), true);
});

test('a published LoRA is downloaded with its base model and passed to the server', async t => {
    const baseData = bytes('plain-base-weights'), loraData = bytes('pena-lora-adapter');
    files['https://example.test/base.gguf'] = baseData;
    files['https://example.test/pena-lora.gguf'] = loraData;
    const { setup, host, root, requests } = await makeSetup(t);
    await setup.run();
    assert.equal(host.starts[0].loraPath, '');

    // Publishing the LoRA swaps the model, so an existing install fetches only what changed.
    setup.release = { ...release,
        model: { name: 'base.gguf', url: 'https://example.test/base.gguf', bytes: baseData.length, sha256: sha(baseData) },
        lora: { name: 'pena-lora.gguf', url: 'https://example.test/pena-lora.gguf', bytes: loraData.length, sha256: sha(loraData) } };
    await host.stop();
    assert.equal(setup.status().installed, false);
    assert.equal(setup.status().downloadBytes, baseData.length + loraData.length);
    const status = await setup.run();
    assert.equal(status.setup.installed, true);
    assert.deepEqual(requests.slice(2).map(request => request.url),
        ['https://example.test/base.gguf', 'https://example.test/pena-lora.gguf']);
    assert.equal(host.starts[1].loraPath, path.join(root, 'models', 'pena-lora.gguf'));
    assert.deepEqual(await readFile(host.starts[1].loraPath), loraData);
    await assert.rejects(stat(path.join(root, 'models', 'pena.gguf')));
});

test('a fresh user gets Qwen3-4B-2507 with optional LoRA preset and without selecting any local files', async t => {
    assert.equal(PENA_RELEASE.models['qwen3-4b-2507'], PENA_RELEASE.model, 'Qwen3-4B-Instruct-2507 is the default model');
    assert.deepEqual(Object.keys(PENA_RELEASE.models), ['qwen3-4b', 'qwen3-4b-2507', 'qwen3-8b', 'qwen3-14b']);
    for (const [id, m] of Object.entries(PENA_RELEASE.models)) {
        assert.equal(m.enableThinking, false, `${id} defaults to non-thinking mode`);
        assert.match(m.sha256, /^[0-9a-f]{64}$/, `${id} has valid SHA-256 pin`);
    }
    assert.equal(PENA_RELEASE.model, QWEN3_4B_2507_MODEL);
    assert.equal(PENA_RELEASE.lora, PENA_LORA_PRESETS['qwen3-4b-2507']);
    const runtime = PENA_RELEASE.builds['win32-x64-vulkan'];
    const publicModel = { ...PENA_RELEASE.model, bytes: modelData.length, sha256: sha(modelData) };
    const publicRelease = { ...PENA_RELEASE,
        builds: { 'win32-x64-vulkan': { ...runtime, files: [
            { ...runtime.files[0], bytes: runtimeZip.length, sha256: sha(runtimeZip) }] } },
        model: publicModel, models: { ...PENA_RELEASE.models, 'qwen3-4b-2507': publicModel }, lora: null, loras: {}
    };
    const downloads = new Map([
        [runtime.files[0].url, runtimeZip],
        [PENA_RELEASE.model.url, modelData]
    ]);
    const { setup, host, root, requests } = await makeSetup(t, {
        release: publicRelease,
        fetchFile: async url => {
            requests.push({ url });
            assert.equal(new URL(url).protocol, 'https:');
            return new Response(downloads.get(url));
        }
    });
    setup.getSettings = () => ({ ...AI_DEFAULTS });
    assert.equal(setup.status().mode, 'managed');
    assert.equal(setup.status().loraAvailable, false);
    assert.equal((await setup.run()).state, 'ready');
    assert.deepEqual(requests.map(request => request.url), [...downloads.keys()]);
    const launch = host.starts[0];
    assert.equal(launch.modelPath, path.join(root, 'models', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'));
    assert.equal(launch.loraPath, '');
    assert.equal(buildLlamaArgs(launch, 49152, 'test-key').includes('--lora'), false);
});

test('the model picked in settings downloads once, and switching back needs no download', async t => {
    const liteData = bytes('lite-weights');
    files['https://example.test/lite.gguf'] = liteData;
    const lite = { name: 'lite.gguf', url: 'https://example.test/lite.gguf', bytes: liteData.length, sha256: sha(liteData) };
    const { setup, host, root, requests } = await makeSetup(t, { release: { ...release, models: { 'qwen3-4b': release.model, 'qwen3-1.7b-lite': lite } } });
    let model = 'qwen3-4b';
    setup.getSettings = () => ({ backend: 'auto', context: 4096, model });
    await setup.run();
    model = 'qwen3-1.7b-lite';
    assert.equal(setup.status().installed, false);
    assert.equal(setup.status().downloadBytes, liteData.length);
    await host.stop();
    await setup.run();
    assert.equal(host.starts[1].modelPath, path.join(root, 'models', 'lite.gguf'));
    assert.deepEqual(requests.slice(2).map(request => request.url), ['https://example.test/lite.gguf'], 'Only the new model downloads');
    model = 'qwen3-4b';
    await host.stop();
    await setup.run({ allowDownload: false });
    assert.equal(host.starts[2].modelPath, path.join(root, 'models', 'pena.gguf'));
    assert.equal(requests.length, 3);
    assert.throws(() => normalizeAISettings({ model: 'llama' }), /Unknown Pena model/);
    assert.equal(normalizeAISettings({}).model, 'qwen3-4b-2507');
    assert.equal(normalizeAISettings({ model: 'inkling' }).model, 'qwen3-4b-2507');
    assert.equal(normalizeAISettings({ model: 'qwen3-1.7b-lite' }).model, 'qwen3-4b-2507');
});

test('an install recorded before model choice still counts as installed', async t => {
    const { setup, root } = await makeSetup(t);
    await setup.run();
    const manifest = JSON.parse(await readFile(path.join(root, 'installed.json'), 'utf8'));
    const { models, ...old } = manifest;
    await writeFile(path.join(root, 'installed.json'), JSON.stringify({ ...old, model: { name: 'pena.gguf', sha256: models['pena.gguf'] } }));
    await setup.configure({ root, getSettings: () => ({ backend: 'auto' }) });
    assert.equal(setup.status().installed, true);
});

test('runtime choice covers NVIDIA drivers, AMD and other systems', () => {
    assert.equal(chooseRuntime({ platform: 'win32', arch: 'x64', nvidiaDriver: 581, preference: 'auto' }), 'win32-x64-cuda13');
    assert.equal(chooseRuntime({ platform: 'win32', arch: 'x64', nvidiaDriver: 560, preference: 'auto' }), 'win32-x64-cuda12');
    assert.equal(chooseRuntime({ platform: 'win32', arch: 'x64', nvidiaDriver: 0, preference: 'auto' }), 'win32-x64-vulkan');
    assert.equal(chooseRuntime({ platform: 'linux', arch: 'x64', nvidiaDriver: 0, preference: 'auto' }), 'linux-x64-vulkan');
    assert.equal(chooseRuntime({ platform: 'darwin', arch: 'arm64', nvidiaDriver: 0, preference: 'auto' }), 'darwin-arm64-metal');
});

test('dynamic hardware picker selects optimal non-thinking model tier by VRAM & LoRA availability', () => {
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 0, hasGpu: false }), 'pena-director-instant');
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 2048, hasGpu: true }), 'pena-director-instant');
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 6144, hasGpu: true }), 'qwen3-4b-2507');
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 8192, hasGpu: true }), 'qwen3-8b');
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 16384, hasGpu: true }), 'qwen3-14b');
    assert.equal(chooseRecommendedDesktopModel({ totalVramMiB: 16384, hasGpu: true, hasLoraFor: id => id === 'qwen3-8b' }), 'qwen3-8b');
    assert.equal(normalizeAISettings({ model: 'qwen3-4b-instruct-2507' }).model, 'qwen3-4b-2507');
    assert.equal(normalizeAISettings({ model: 'qwen3-8b' }).model, 'qwen3-8b');
    assert.equal(normalizeAISettings({ model: 'qwen3-14b' }).model, 'qwen3-14b');
});

test('open-ended question classifier and verified mentor anchors', () => {
    assert.equal(isOpenEndedConversationQuestion('Be honest — is playing 1-minute bullet every night ruining my real chess?'), true);
    assert.equal(isOpenEndedConversationQuestion("Who's a fun classic world champion to study if I love creative attacking chess?"), true);
    assert.equal(isOpenEndedConversationQuestion('I keep mixing up pins and skewers. What is the simplest difference between them?'), true);
    assert.equal(isOpenEndedConversationQuestion('Should I play Nf6 or O-O here?'), false);
    assert.equal(isOpenEndedConversationQuestion('Why is Bc4 bad?'), false);

    const pinMsgs = buildOpenEndedMentorPrompt('What is the difference between a pin and a skewer?', { eloBand: '600-1000', elo: 750 });
    assert.equal(pinMsgs[0].role, 'system');
    assert.match(pinMsgs[0].content, /LESS valuable piece stands in front/i);
    assert.match(pinMsgs[0].content, /MORE valuable piece stands in FRONT/i);

    const tiltMsgs = buildOpenEndedMentorPrompt('I just lost 6 games in a row, should I keep playing?', { eloBand: '600-1000', elo: 950 });
    assert.match(tiltMsgs[0].content, /STOPPING for tonight/i);
});
