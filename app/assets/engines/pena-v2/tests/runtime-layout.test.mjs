import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);

test('Pena ships only runtime assets, knowledge pack shards, and voice vendor files', () => {
    for(const entry of readdirSync(root, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false, entry.name);
        if(entry.isDirectory()) assert.ok(['vendor', 'tests', 'knowledge-pack', 'legacy'].includes(entry.name), entry.name);
        else assert.ok(/(?:\.js|\.css|\.txt)$/.test(entry.name)
            || ['.gitignore', '.htaccess', 'package.json', 'NOTICE'].includes(entry.name), entry.name);
    }
    for(const retired of [
        'god-brain-v2.js', 'god-brain-bridge.js', 'discourse-bandit.js', 'classical-chess-ml.js',
        'app-worker.js', 'v3-coach-runtime.js', 'local-model.js', 'lora-store.js',
        'vendor/wllama.js', 'vendor/wllama.wasm', 'vendor/tokenizer.js',
        'vendor/recognition-worker.js', 'vendor/vad-worker.js'
    ]) {
        assert.equal(existsSync(new URL(retired, root)), false, `retired file still exists: ${retired}`);
    }
    for(const shard of readdirSync(new URL('knowledge-pack/', root), { withFileTypes: true })) {
        assert.equal(shard.isFile(), true, shard.name);
        assert.ok(/\.(?:bin|json)$/.test(shard.name), shard.name);
    }
    assert.equal(JSON.parse(readFileSync(new URL('package.json', root))).dependencies, undefined);
    for(const file of [
        'ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm', 'onnxruntime-web-LICENSE',
        'zonos3/engine.js', 'zonos3/worker.js', 'zonos3/codec-worker.js', 'zonos3/frame.js',
        'zonos3/frame.html', 'zonos3/LICENSE', 'zonos3/NOTICE',
        'zonos3/third_party/licenses/fusealign-multilingual-Apache-2.0.txt',
        'zonos3/third_party/licenses/z-speech-alignment-MIT.txt', 'zonos3/gpu-oom.patch'
    ]) {
        assert.ok(existsSync(new URL(`vendor/${file}`, root)), file);
    }
});

test('live entry points, voice worker, and binprop helpers resolve cleanly', () => {
    const visited = new Set();
    function visit(url) {
        if(visited.has(url.href)) return;
        visited.add(url.href);
        assert.ok(existsSync(url), fileURLToPath(url));
        assert.doesNotMatch(url.href, /\/pena\/|\/Users\/|\/tools\/pena-v2\/|\/tests\/|\/legacy\//i);
        if(!url.href.endsWith('.js') || url.href.includes('/vendor/')) return;
        const source = readFileSync(url, 'utf8');
        if(url.href.startsWith(root.href)) assert.doesNotMatch(source, /['"`][A-Za-z]:[\\/]|file:\/\/|Pena-chat|tools-dev\/pena/);
        for(const [, spec] of source.matchAll(/(?:from\s*|import\s*\(\s*|new URL\(\s*)['"](\.[^'"]+)['"]/g)) {
            visit(new URL(spec, url));
        }
    }
    for(const name of ['service.js', 'migrate.js', 'app-settings.js', 'voice-worker.js', 'binprop-full.js', 'binprop-chess.js']) {
        visit(new URL(name, root));
    }
    const coachUrl = new URL('../../../../coach/coach.js', root);
    const coachSrc = readFileSync(coachUrl, 'utf8');
    for(const [, rel] of coachSrc.matchAll(/pena-v2\/([a-zA-Z0-9._-]+\.js)/g)) {
        visit(new URL(rel, root));
    }

    const legacyV1Monoliths = [
        'coaching-brief.js', 'strategic-concepts.js', 'causal-why.js', 'why-engine.js',
        'dialogue-state.js', 'coaching-policy.js', 'chess-truth-gate.js', 'human-voice-composer.js',
        'pedagogy-knowledge.js', 'factsheet.js', 'questions.js', 'commentary.js',
        'timeline.js', 'position-story.js', 'thought-injection.js', 'auto-alerts.js',
        'emotional-state.js', 'loop-guard.js', 'grounding.js', 'coaching.js',
        'piece-claims.js', 'move-claims.js', 'strategy.js', 'coaching-director.js',
        'speech-normalize.js', 'thought-time.js', 'position.js', 'positions.js', 'spatial.js',
        'fen-parser.js', 'safety.js'
    ];
    for(const dead of legacyV1Monoliths) {
        const deadHref = new URL(dead, root).href;
        assert.equal(visited.has(deadHref), false, `legacy v1 module must not be reachable from live runtime: ${dead}`);
        assert.equal(existsSync(new URL(dead, root)), false, `legacy v1 module must stay archived under legacy/: ${dead}`);
    }
});
