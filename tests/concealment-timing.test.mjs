import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app/assets/js/globals.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('function APPLY_ASSISTANCE_CONCEALMENT('),
    source.indexOf('function HANDLE_INPUT_ACTION('));
const state = source.match(/^let CONCEAL_[A-Z_]+ = .*;$/gm).join('\n');

async function fixture({ hide = 4000, delays = [2000] } = {}) {
    let now = 0, nextTimer = 0;
    const timers = new Map(), transitions = [], rendered = [], errors = [];
    const input = { checked: false, dispatchEvent() {} };
    const config = { global: { concealAssistanceActive: false, concealAssistanceAutoDelayMs: hide, profiles: {} } };
    const profiles = delays.map((delay, index) => ({
        name: `profile-${index}`, config: { engineEnabled: true, moveDisplayDelay: delay }
    }));
    const instance = {
        instanceID: 'board', currentFen: 'A', instanceClosed: false,
        BoardDrawer: { boardContainerElem: { style: {} } },
        pV: Object.fromEntries(profiles.map(profile => [profile.name, {}])),
        CommLink: { commands: { applyAssistanceConcealment: async () => {} } },
        isLearningProfile: () => false,
        displayMoves: async (moves, profile) => {
            rendered.push({ at: now, moves, profile });
            instance.pV[profile].pendingMoveDisplay = null;
        }
    };
    let dynamicValue = false;
    const context = {
        CONCEAL_ASSISTANCE_ACTIVE_KEY: 'concealAssistanceActive',
        CONCEAL_ASSISTANCE_DELAY_KEY: 'concealAssistanceAutoDelayMs',
        DYNAMIC_SETTINGS_STORAGE_KEY: 'dynamicSettings',
        USERSCRIPT_SHARED_VARS: { gmConfigKey: 'config' },
        USERSCRIPT: { getValue: async () => config },
        GET_GM_CFG_VALUE: async key => config.global[key],
        GET_PROFILES: async () => profiles,
        RESOLVE_GM_CFG_VALUE: (config, key) => key === 'engineEnabled' || dynamicValue,
        Date: { now: () => now },
        setTimeout: (callback, delay) => {
            const id = ++nextTimer;
            timers.set(id, { callback, at: now + delay });
            return id;
        },
        clearTimeout: id => timers.delete(id),
        window: { AcasInstances: [{ instance }] },
        document: {
            querySelector: () => input,
            querySelectorAll: () => [{
                classList: { toggle: (name, hidden) => transitions.push({ at: now, hidden }) }
            }]
        },
        Event: class {},
        console: { warn() {}, error: (...args) => errors.push(args) },
        toast: { warning() {} }, TRANS_OBJ: null
    };
    vm.runInNewContext(`${state}\n${functions}\nglobalThis.api = {
        start: START_CONCEAL_ASSISTANCE_POSITION,
        sync: SYNC_ASSISTANCE_CONCEALMENT,
        run: RUN_CONCEAL_ASSISTANCE_AUTO_DELAY,
        set: SET_CONCEAL_ASSISTANCE,
        hidden: () => CONCEAL_ASSISTANCE_ACTIVE
    };`, context);
    const { api } = context;
    await api.sync();
    return {
        api, config, profiles, instance, rendered, transitions, errors, context, input,
        start: async (fen = instance.currentFen) => {
            instance.currentFen = fen;
            await api.start(instance, fen, now);
        },
        manual: async hidden => {
            config.global.concealAssistanceActive = hidden;
            await api.set(hidden, false);
        },
        dynamic: async hidden => {
            config.global.profiles[profiles[0].name] = {
                dynamicSettings: { concealAssistanceActive: { enabled: true } }
            };
            dynamicValue = hidden;
            await api.sync();
        },
        advance: async milliseconds => {
            const target = now + milliseconds;
            for(;;) {
                const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
                if(!next || next[1].at > target) break;
                now = next[1].at;
                timers.delete(next[0]);
                next[1].callback();
                await Promise.resolve();
            }
            now = target;
            await Promise.resolve();
            assert.deepEqual(errors, []);
        }
    };
}

test('Move Delay 2000 and Auto Conceal 4000 give one two-second window per position', async () => {
    const f = await fixture();
    const savedConfig = JSON.stringify(f.config);
    await f.start();
    assert.equal(f.api.hidden(), true);
    assert.equal(f.input.checked, true);
    await f.advance(1999);
    assert.equal(f.api.hidden(), true);
    await f.advance(1);
    assert.equal(f.api.hidden(), false);
    assert.equal(f.input.checked, false);
    await f.advance(1999);
    assert.equal(f.api.hidden(), false);
    await f.advance(1);
    assert.equal(f.api.hidden(), true);
    assert.equal(f.input.checked, true);
    await f.advance(10000);
    assert.equal(f.api.hidden(), true, 'the window does not loop');
    assert.equal(JSON.stringify(f.config), savedConfig, 'automatic timing never changes saved concealment');
});

test('new positions replace old deadlines and duplicate calculations do not restart the window', async () => {
    const f = await fixture();
    await f.start();
    await f.advance(1000);
    await f.start('B');
    await f.advance(1000);
    assert.equal(f.api.hidden(), true, 'A cannot reveal B');
    await f.advance(1000);
    assert.equal(f.api.hidden(), false);
    await f.start('B');
    await f.advance(1000);
    assert.equal(f.api.hidden(), false, 'A cannot conceal B');
    await f.advance(1000);
    assert.equal(f.api.hidden(), true, 'duplicate B did not extend its deadline');
});

test('checking Conceal Assistance does not block the next timed reveal', async () => {
    const f = await fixture();
    await f.manual(true);
    await f.start();
    await f.advance(1000);
    await f.manual(true);
    await f.dynamic(true);
    await f.dynamic(false);
    await f.advance(1000);
    assert.equal(f.api.hidden(), false);
    assert.equal(f.input.checked, false);
    await f.api.sync();
    assert.equal(f.api.hidden(), false, 'the saved checked value is not a master switch');
    await f.advance(2000);
    assert.equal(f.api.hidden(), true);
    await f.manual(false);
    assert.equal(f.api.hidden(), false);
    await f.advance(3999);
    assert.equal(f.api.hidden(), false);
    await f.advance(1);
    assert.equal(f.api.hidden(), true);
    await f.start('C');
    await f.advance(2000);
    assert.equal(f.api.hidden(), false);
});

test('with both timers disabled the checkbox and dynamic concealment still work', async () => {
    const f = await fixture({ hide: 0, delays: [0] });
    await f.start();
    await f.advance(10000);
    assert.equal(f.api.hidden(), false);
    await f.dynamic(true);
    assert.equal(f.api.hidden(), true);
    await f.dynamic(false);
    assert.equal(f.api.hidden(), false);
    await f.manual(true);
    await f.start('B');
    assert.equal(f.api.hidden(), true);
});

test('turning off both timers cancels transitions without changing the live checkbox', async () => {
    const f = await fixture();
    await f.start();
    await f.advance(1000);
    f.config.global.concealAssistanceAutoDelayMs = 0;
    f.profiles[0].config.moveDisplayDelay = 0;
    await f.api.run();
    assert.equal(f.api.hidden(), true);
    await f.advance(10000);
    assert.equal(f.api.hidden(), true);
    assert.equal(f.input.checked, true);
});

test('Move Delay without Auto Conceal never touches concealment', async () => {
    for(const checked of [false, true]) {
        const f = await fixture({ hide: 0, delays: [2000, 3000] });
        if(checked) await f.manual(true);
        const before = f.transitions.length;
        await f.start();
        await f.advance(10000);
        await f.start('B');
        await f.api.sync();
        await f.advance(10000);
        assert.equal(f.api.hidden(), checked);
        assert.equal(f.input.checked, checked);
        assert.deepEqual(f.transitions.slice(before), []);
    }
});

test('manual reveal before the scheduled reveal does not immediately hide again', async () => {
    const f = await fixture();
    await f.start();
    await f.advance(1000);
    await f.manual(false);
    assert.equal(f.input.checked, false);
    await f.advance(2999);
    assert.equal(f.input.checked, false);
    await f.advance(1);
    assert.equal(f.input.checked, true);
});

test('enabled profiles reveal at the earliest Move Delay without letting a disabled profile shorten it', async () => {
    const f = await fixture({ delays: [3000, 2000, 0] });
    f.profiles[2].config.engineEnabled = false;
    await f.start();
    await f.advance(1999);
    assert.equal(f.api.hidden(), true);
    await f.advance(1);
    assert.equal(f.api.hidden(), false);
    await f.advance(2000);
    assert.equal(f.api.hidden(), true);
});

test('a Move Delay at or beyond the concealment deadline never opens a late window', async () => {
    for(const reveal of [4000, 5000]) {
        const f = await fixture({ delays: [reveal] });
        await f.start();
        await f.advance(10000);
        assert.equal(f.api.hidden(), true);
        assert.equal(f.transitions.filter(event => !event.hidden && event.at > 0).length, 0);
    }
});

test('reveal only flushes suggestions belonging to the current position', async () => {
    const f = await fixture();
    const variables = f.instance.pV['profile-0'];
    variables.hintCandidates = { fen: 'old' };
    variables.pendingMoveDisplay = [[{ positionFen: 'old' }], 'profile-0', true];
    await f.start();
    await f.advance(2000);
    assert.equal(f.rendered.length, 0);
    await f.start('B');
    variables.hintCandidates = { fen: 'B' };
    variables.pendingMoveDisplay = [[{ positionFen: 'B' }], 'profile-0', true];
    await f.advance(2000);
    assert.equal(f.rendered.length, 1);
    assert.equal(f.rendered[0].moves[0].positionFen, 'B');
});

test('closed boards cancel their window and stale settings reads cannot reveal a newer position', async () => {
    const f = await fixture();
    let finishRead;
    const reading = new Promise(started => {
        f.context.GET_PROFILES = () => new Promise(resolve => {
            finishRead = resolve;
            started();
        });
    });
    const old = f.start();
    await reading;
    f.context.GET_PROFILES = async () => f.profiles;
    await f.start('B');
    finishRead(f.profiles);
    await old;
    await f.advance(1000);
    assert.equal(f.api.hidden(), true);
    f.instance.instanceClosed = true;
    await f.api.sync();
    assert.equal(f.api.hidden(), false);
    await f.advance(10000);
    assert.equal(f.api.hidden(), false);
});

test('editing Move Delay reschedules against the original position rather than extending its window', async () => {
    const f = await fixture();
    await f.start();
    await f.advance(1000);
    f.profiles[0].config.moveDisplayDelay = 3000;
    await f.api.run();
    await f.advance(1000);
    assert.equal(f.api.hidden(), true);
    await f.advance(1000);
    assert.equal(f.api.hidden(), false);
    await f.advance(1000);
    assert.equal(f.api.hidden(), true);
});

test('a new position arriving during a manual reveal cannot cancel the user action', async () => {
    const f = await fixture();
    await f.start();
    await f.manual(true);
    let finishRead;
    const reading = new Promise(started => {
        f.context.USERSCRIPT.getValue = () => new Promise(resolve => {
            finishRead = resolve;
            started();
        });
    });
    const reveal = f.manual(false);
    await reading;
    f.context.USERSCRIPT.getValue = async () => f.config;
    await f.start('B');
    finishRead(f.config);
    await reveal;
    assert.equal(f.api.hidden(), false);
    await f.advance(1000);
    assert.equal(f.api.hidden(), false);
    await f.advance(3000);
    assert.equal(f.api.hidden(), true);
});

test('profile syncs around a new move keep timed concealment from flashing', async () => {
    for(const delays of [[0, 0], [1000, 2000]]) {
        const f = await fixture({ hide: 4000, delays });
        await f.start('A');
        await f.advance(4000);
        assert.equal(f.api.hidden(), true);
        const before = f.transitions.length;
        f.instance.currentFen = 'B';
        await f.api.sync();
        const starting = f.start('B');
        await f.api.sync();
        await starting;
        await f.api.sync();
        assert.deepEqual(f.transitions.slice(before).map(({ hidden }) => hidden), delays[0] ? [] : [false], String(delays));
        assert.deepEqual(f.errors, []);
    }
});
