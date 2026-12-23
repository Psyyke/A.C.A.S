import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import {
    CONCEPT_DEMOS,
    CONCEPT_DEMO_BADGE,
    CONCEPT_DEMO_MAP,
    buildConceptDemoSlides,
    countPiecesOnFen,
    matchConceptDemoQuery,
    validateDemoArrow
} from '../concept-demos.js';
import {
    MAX_SLIDE_ARROWS,
    MAX_SLIDE_SQUARES,
    buildSentenceSlides,
    createSlidePlaybackController,
    validateArrowOnFen
} from '../slide-director.js';
import { compileTeaching, splitTeachingSentences } from '../narration.js';
import { PenaSpeech } from '../speech.js';

const EXPECTED_26_IDS = [
    // Tactical (12)
    'fork',
    'pin',
    'skewer',
    'discovered_attack',
    'discovered_check',
    'double_check',
    'overloaded_defender',
    'deflection',
    'decoy',
    'zwischenzug',
    'back_rank_mate',
    'smothered_mate',
    // Beginner Fundamentals & Endgames (7)
    'ladder_mate',
    'stalemate',
    'opposition',
    'rule_of_the_square',
    'rook_behind_passed_pawn',
    'philidor_defense',
    'lucena_bridge',
    // Strategic & Imbalance (7)
    'bad_bishop',
    'knight_outpost',
    'passed_pawn',
    'minority_attack',
    'prophylaxis',
    'isolated_queen_pawn',
    'weak_squares'
];

test('all 26 concept demos pass 100% chess.js FEN legality, sequential moveSan replay, piece budget, and arrow/square geometry', () => {
    assert.equal(CONCEPT_DEMOS.length, 26, 'Must define exactly 26 curated concept demos');
    for(const id of EXPECTED_26_IDS) {
        assert.ok(CONCEPT_DEMO_MAP.has(id), `Missing concept demo "${id}"`);
    }

    for(const demo of CONCEPT_DEMOS) {
        const slides = buildConceptDemoSlides(demo.id);
        assert.ok(Array.isArray(slides), `Demo "${demo.id}" must return slide array`);
        assert.ok(slides.length >= 2 && slides.length <= 4, `Demo "${demo.id}" slide count ${slides.length} must be 2–4`);

        const pieceCount = countPiecesOnFen(demo.initialFen);
        assert.ok(pieceCount >= 3 && pieceCount <= 12,
            `Demo "${demo.id}" piece count ${pieceCount} must be stripped-down (3–12 pieces)`);

        for(let i = 0; i < slides.length; i++) {
            const slide = slides[i];
            assert.equal(slide.index, i);
            assert.equal(slide.total, slides.length);
            assert.equal(slide.isDemo, true);
            assert.equal(slide.badgeText, CONCEPT_DEMO_BADGE);
            assert.equal(slide.verified, true);
            assert.equal(slide.holdUntilSpeechEnd, true);
            assert.ok(slide.spokenText.length > 15, `Demo "${demo.id}" slide ${i} needs clear spoken explanation`);

            // FEN legality
            const board = new Chess();
            assert.equal(board.load(slide.fen), true, `Demo "${demo.id}" slide ${i} has illegal FEN: ${slide.fen}`);

            // Clutter caps & geometry verification
            assert.ok(slide.arrows.length <= MAX_SLIDE_ARROWS, `Demo "${demo.id}" slide ${i} exceeds arrow cap`);
            assert.ok(slide.squares.length <= MAX_SLIDE_SQUARES, `Demo "${demo.id}" slide ${i} exceeds square cap`);
            for(const sq of slide.squares) {
                assert.match(sq, /^[a-h][1-8]$/, `Invalid square "${sq}" in "${demo.id}" slide ${i}`);
            }
            for(const arrow of slide.arrows) {
                assert.ok(board.get(arrow.from), `Demo "${demo.id}" slide ${i} arrow ${arrow.from}->${arrow.to} starts on empty square`);
                assert.equal(validateDemoArrow(slide.fen, arrow), true,
                    `Demo "${demo.id}" slide ${i} arrow ${arrow.from}->${arrow.to} (${arrow.role}) failed validateDemoArrow`);
                assert.equal(validateArrowOnFen(arrow.from, arrow.to, slide.fen, arrow.role), true,
                    `Demo "${demo.id}" slide ${i} arrow ${arrow.from}->${arrow.to} (${arrow.role}) failed validateArrowOnFen`);
            }

            // Sequential moveSan replay to next slide's FEN
            if(i < slides.length - 1) {
                assert.ok(slide.moveSan, `Demo "${demo.id}" non-final slide ${i} must provide a legal moveSan`);
                const played = board.move(slide.moveSan);
                assert.ok(played, `Demo "${demo.id}" slide ${i} moveSan "${slide.moveSan}" is illegal on ${slide.fen}`);
                assert.equal(board.fen().split(' ').slice(0, 2).join(' '),
                    slides[i + 1].fen.split(' ').slice(0, 2).join(' '),
                    `Demo "${demo.id}" slide ${i} moveSan "${slide.moveSan}" must transition cleanly to slide ${i + 1} FEN`);
            } else {
                assert.equal(slide.moveSan, null, `Demo "${demo.id}" final slide should have moveSan === null`);
            }
        }
    }

    // Spot-check concrete chess outcomes on mate & stalemate demos.
    for(const mateId of ['back_rank_mate', 'smothered_mate', 'ladder_mate', 'deflection']) {
        const finalBoard = new Chess(buildConceptDemoSlides(mateId).at(-1).fen);
        assert.equal(finalBoard.in_checkmate(), true, `"${mateId}" final slide must be real checkmate`);
    }
    const staleBoard = new Chess(buildConceptDemoSlides('stalemate').at(-1).fen);
    assert.equal(staleBoard.in_stalemate(), true, '"stalemate" final slide must be real stalemate');
});

test('matchConceptDemoQuery matches all 26 natural concept questions and ignores ordinary in-game move coaching questions', () => {
    const positiveCases = [
        ['what is a fork?', 'fork'],
        ['explain what a pin is', 'pin'],
        ['what is a skewer?', 'skewer'],
        ['how does a discovered attack work?', 'discovered_attack'],
        ['show me an example of a discovered check', 'discovered_check'],
        ['what is a double check?', 'double_check'],
        ['show me an example of an overloaded defender', 'overloaded_defender'],
        ['explain deflection', 'deflection'],
        ['what is a decoy?', 'decoy'],
        ['what is a zwischenzug?', 'zwischenzug'],
        ['what is a back rank mate?', 'back_rank_mate'],
        ['demonstrate smothered mate', 'smothered_mate'],
        ['teach me ladder mate', 'ladder_mate'],
        ['what is stalemate?', 'stalemate'],
        ['explain opposition', 'opposition'],
        ['how does the rule of the square work?', 'rule_of_the_square'],
        ['what is rook behind the passed pawn?', 'rook_behind_passed_pawn'],
        ['explain the philidor defense', 'philidor_defense'],
        ['what is the lucena position?', 'lucena_bridge'],
        ["what's a bad bishop?", 'bad_bishop'],
        ['what is a knight outpost?', 'knight_outpost'],
        ['what is a passed pawn?', 'passed_pawn'],
        ['tell me about the minority attack', 'minority_attack'],
        ['how does prophylaxis work?', 'prophylaxis'],
        ['what is an isolated queen pawn?', 'isolated_queen_pawn'],
        ['what are weak squares?', 'weak_squares']
    ];

    for(const [query, expectedId] of positiveCases) {
        const matched = matchConceptDemoQuery(query);
        assert.equal(matched?.id, expectedId, `Expected "${query}" -> "${expectedId}", got "${matched?.id || null}"`);
    }

    // Must NEVER hijack normal in-game coaching / move / tactical position questions!
    const negativeCases = [
        'should I play Nf3?',
        'why is e4 good here?',
        'do I have a fork here?',
        'is my knight pinned?',
        'is there a back rank mate in this position?',
        'how do I stop the skewer?',
        'can I play h3 for prophylaxis?',
        'why did you recommend O-O?',
        'is my bishop on c1 a bad bishop?',
        'what should I play right now?',
        'is this stalemate?',
        'do I have a passed pawn on b5?'
    ];
    for(const query of negativeCases) {
        assert.equal(matchConceptDemoQuery(query), null, `Must NOT hijack in-game question: "${query}"`);
    }
});

test('splitTeachingSentences preserves move numbers, ellipses, SANs, and abbreviations', () => {
    const prose = '1. e4 e5 2. Nf3 attacks e5, e.g. ...Nc6 defends it. Watch out for Bxb5+! That keeps your king safe.';
    const sentences = splitTeachingSentences(prose);
    assert.deepEqual(sentences.map(s => s.text), [
        '1. e4 e5 2. Nf3 attacks e5, e.g. ...Nc6 defends it.',
        'Watch out for Bxb5+!',
        'That keeps your king safe.'
    ]);
});

test('buildSentenceSlides compiles 1 verified slide per sentence, fuses visualAnchors contextually, caps clutter, and carries forward follow-ups', () => {
    // Fried Liver / Italian setup where Black faces Nxf7 threat, and d5 is the best move.
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4';
    const text = 'Watch out, White threatens Nxf7 right now. Play d5 to block the c4 bishop immediately. That shuts down their whole attack cleanly.';

    const slides = buildSentenceSlides(text, fen, {
        playerColor: 'b',
        visualAnchors: {
            primaryMove: { from: 'd7', to: 'd5', san: 'd5' },
            threat: { from: 'g5', to: 'f7', san: 'Nxf7' },
            // Deliberately inject a phantom arrow from an empty square and an illegal knight jump to prove strict rejection!
            arrows: [
                { from: 'a4', to: 'h4', role: 'attack', always: true },
                { from: 'g8', to: 'a1', role: 'move', always: true }
            ]
        }
    });

    assert.equal(slides.length, 3);

    // Slide 0: Threat sentence gets Nxf7 threat arrow (g5 -> f7), NOT d7 -> d5!
    const s0 = slides[0];
    assert.equal(s0.id, 'slide-0');
    assert.equal(s0.index, 0);
    assert.equal(s0.total, 3);
    assert.equal(s0.verified, true);
    assert.equal(s0.holdUntilSpeechEnd, true);
    assert.ok(s0.references.arrows.some(a => a.from === 'g5' && a.to === 'f7'),
        `Slide 0 should show g5->f7 threat arrow, got ${JSON.stringify(s0.references.arrows)}`);
    assert.ok(!s0.references.arrows.some(a => a.from === 'd7' && a.to === 'd5'),
        'Slide 0 must NOT prematurely leak Slide 1 recommendation arrow');

    // Slide 1: Recommendation sentence gets d7 -> d5 move arrow!
    const s1 = slides[1];
    assert.equal(s1.id, 'slide-1');
    assert.ok(s1.references.arrows.some(a => a.from === 'd7' && a.to === 'd5' && a.role === 'move'),
        `Slide 1 should show d7->d5 move arrow, got ${JSON.stringify(s1.references.arrows)}`);
    assert.ok(s1.references.moves.some(([from, to]) => from === 'd7' && to === 'd5'),
        'Slide 1 references.moves must match teacher.js format');

    // Slide 2: Short continuation follow-up inherits Slide 1 instead of going blank!
    const s2 = slides[2];
    assert.equal(s2.id, 'slide-2');
    assert.equal(s2.carriedForward, true);
    assert.ok(s2.references.arrows.some(a => a.from === 'd7' && a.to === 'd5'),
        'Slide 2 should inherit Slide 1 visuals via carryForward');

    // Also verify exact "That wins the exchange cleanly." carry-forward on a clean fork position (and no carry-forward on topic pivot).
    const forkFen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1';
    const forkSlides = buildSentenceSlides(
        'Play Nc7+ to fork the king and rook. That wins the exchange cleanly. Meanwhile, stay calm and keep things simple.',
        forkFen,
        { playerColor: 'w' }
    );
    assert.equal(forkSlides.length, 3);
    assert.ok(forkSlides[0].references.arrows.some(a => a.from === 'd5' && a.to === 'c7'));
    assert.equal(forkSlides[1].carriedForward, true);
    assert.ok(forkSlides[1].references.arrows.some(a => a.from === 'd5' && a.to === 'c7'));
    assert.equal(forkSlides[2].carriedForward, false, 'Topic pivot sentence must not blindly carry forward');
    assert.equal(forkSlides[2].references.arrows.length, 0);

    // Strict invariants on ALL slides: clutter caps, zero phantom arrows, 1-to-1 arrow partitioning.
    for(const slide of slides) {
        assert.ok(slide.references.arrows.length <= MAX_SLIDE_ARROWS);
        assert.ok(slide.references.squares.length <= MAX_SLIDE_SQUARES);
        assert.ok(!slide.references.arrows.some(a => a.from === 'a4' || a.from === 'g8'),
            'Phantom/illegal injected arrows must NEVER survive validation');
        const bucketCount = slide.references.moves.length + slide.references.plans.length + slide.references.relations.length;
        assert.equal(bucketCount, slide.references.arrows.length,
            'teacher.js buckets (moves + plans + relations) must partition arrows 1-to-1 without duplicates');
        for(const arrow of slide.references.arrows) {
            assert.equal(validateArrowOnFen(arrow.from, arrow.to, slide.positionFen, arrow.role), true,
                `Slide ${slide.index} arrow ${arrow.from}->${arrow.to} must validate on slide.positionFen`);
        }
    }

    // Concept question attaches minimal-piece Concept Demo deck on slides!
    const demoSlides = buildSentenceSlides('A skewer forces a valuable piece to step aside.', fen, {
        playerColor: 'w',
        question: 'what is a skewer?'
    });
    assert.equal(demoSlides.length, 1);
    assert.ok(Array.isArray(demoSlides[0].demo) && demoSlides[0].demo.length === 4);
    assert.equal(demoSlides[0].demo[0].conceptId, 'skewer');
});

test('createSlidePlaybackController holds slides persistently across full speech, ignores stale end events, clears on board change, and handles hover replay', () => {
    const shown = [];
    const cleared = [];
    const controller = createSlidePlaybackController({
        onShowSlide: (slide, opts) => shown.push({ id: slide.id, persistent: opts.persistent, isHover: opts.isHover }),
        onClear: info => cleared.push(info.reason),
        fallbackDurationMs: 5000
    });

    const fen1 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const fen2 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const slide0 = { id: 'slide-0', index: 0, positionFen: fen1, holdUntilSpeechEnd: true, references: { squares: ['e4'], arrows: [] } };
    const slide1 = { id: 'slide-1', index: 1, positionFen: fen1, holdUntilSpeechEnd: true, references: { squares: ['f3'], arrows: [] } };

    // Sentence 0 starts speaking -> held persistently (no 1400ms timer!).
    controller.onSentenceSpeechStart(slide0);
    assert.deepEqual(shown.at(-1), { id: 'slide-0', persistent: true, isHover: false });
    assert.equal(cleared.length, 0);

    // Sentence 1 seamlessly takes over before/at Sentence 0 end -> stale end of slide-0 must NOT clear slide-1!
    controller.onSentenceSpeechStart(slide1);
    assert.deepEqual(shown.at(-1), { id: 'slide-1', persistent: true, isHover: false });
    controller.onSentenceSpeechEnd('slide-0');
    assert.equal(cleared.length, 0, 'Stale speech-end for slide-0 must not wipe slide-1');
    assert.equal(controller.getState().activeSlideId, 'slide-1');

    // Hovering slide-0 during active speech previews slide-0; leaving hover restores active slide-1!
    controller.onHoverSlide(slide0);
    assert.deepEqual(shown.at(-1), { id: 'slide-0', persistent: true, isHover: true });
    controller.onLeaveSlide();
    assert.deepEqual(shown.at(-1), { id: 'slide-1', persistent: true, isHover: false });

    // Speech finishes on slide-1 -> clears cleanly!
    controller.onSentenceSpeechEnd('slide-1');
    assert.deepEqual(cleared, ['speech-end']);
    assert.equal(controller.getState().activeSlideId, null);

    // Hovering after speech ends previews and clears on leave.
    controller.onHoverSlide(slide0);
    assert.deepEqual(shown.at(-1), { id: 'slide-0', persistent: true, isHover: true });
    controller.onLeaveSlide();
    assert.deepEqual(cleared, ['speech-end', 'hover-leave']);

    // Board position change immediately clears an active slide!
    controller.activateSlide(slide0, { persistent: true });
    assert.equal(controller.getState().activeSlideId, 'slide-0');
    controller.onBoardPositionChanged(fen2);
    assert.deepEqual(cleared, ['speech-end', 'hover-leave', 'board-changed']);
    assert.equal(controller.getState().activeSlideId, null);

    controller.dispose();
});

test('PenaSpeech.say fires exact onStart and onEnd callbacks across both ZONOS3 audio playback and Web Speech API fallback', async () => {
    // 1. Mocked ZONOS3 WebAudio playback (natural completion + stop() interruption).
    {
        const events = [];
        const speech = new PenaSpeech(() => {}, err => { throw err; });
        const createdSources = [];
        speech.context = {
            currentTime: 0,
            destination: {},
            resume: async () => {},
            createBuffer: (_ch, len, rate) => ({
                duration: len / rate,
                copyToChannel() {}
            }),
            createBufferSource: () => {
                const src = {
                    buffer: null,
                    connect() {},
                    start() {},
                    stop() { this.onended?.(); },
                    onended: null
                };
                createdSources.push(src);
                return src;
            }
        };
        speech.request = async () => ({ audio: new Float32Array(4410), sampleRate: 44100 });

        speech.say(
            'Play knight to f3 right away.',
            { penaSpeech: 'neural', penaSpeechRate: 1, penaZonosVoice: 'builtin-pena' },
            () => events.push('legacyStart'),
            [],
            {
                onStart: () => events.push('audioStart'),
                onEnd: info => events.push(`audioEnd:${info.interrupted ? 'interrupted' : 'clean'}`)
            }
        );

        await speech.queue;
        // Wait briefly for the 20ms scheduled start timeout in PenaSpeech
        await new Promise(resolve => setTimeout(resolve, 45));
        assert.ok(events.includes('legacyStart'));
        assert.ok(events.includes('audioStart'));
        assert.ok(!events.some(e => e.startsWith('audioEnd')), 'onEnd must NOT fire before audio finishes!');

        // Simulate exact end of AudioBufferSourceNode playback
        createdSources[0].onended();
        assert.deepEqual(events.filter(e => e.startsWith('audio')), ['audioStart', 'audioEnd:clean']);

        // Interruption via stop() mid-playback fires onStart then onEnd({ interrupted: true }) exactly once!
        speech.context.currentTime = 2;
        const interruptedEvents = [];
        speech.say(
            'Second sentence interrupted mid-flight.',
            { penaSpeech: 'neural', penaSpeechRate: 1, penaZonosVoice: 'builtin-pena' },
            () => {},
            [],
            {
                onStart: () => interruptedEvents.push('start'),
                onEnd: info => interruptedEvents.push(`end:${info.interrupted}`)
            }
        );
        await speech.queue;
        await new Promise(resolve => setTimeout(resolve, 45));
        speech.stop();
        assert.deepEqual(interruptedEvents, ['start', 'end:true']);
    }

    // 2. Mocked Web Speech API fallback (browser TTS).
    {
        const originalWindow = globalThis.window;
        const originalUtterance = globalThis.SpeechSynthesisUtterance;
        const events = [];
        let lastUtterance = null;
        globalThis.SpeechSynthesisUtterance = class MockUtterance {
            constructor(text) { this.text = text; }
        };
        globalThis.window = {
            speechSynthesis: {
                getVoices: () => [{ voiceURI: 'en-test', lang: 'en-US', name: 'Test' }],
                speak: utt => {
                    lastUtterance = utt;
                    setTimeout(() => utt.onstart?.(), 5);
                    setTimeout(() => utt.onend?.(), 25);
                },
                cancel() {}
            }
        };
        try {
            const speech = new PenaSpeech(() => {}, err => { throw err; });
            speech.say(
                'Castle kingside to keep your king safe.',
                { penaSpeech: 'browser', penaSpeechRate: 1, penaBrowserVoice: 'auto', languageCode: 'en', languageName: 'English' },
                () => events.push('legacyStart'),
                [],
                {
                    onStart: () => events.push('browserStart'),
                    onEnd: info => events.push(`browserEnd:${info.interrupted}`)
                }
            );
            await speech.queue;
            assert.ok(lastUtterance);
            assert.deepEqual(events, ['legacyStart', 'browserStart', 'browserEnd:false']);
        } finally {
            globalThis.window = originalWindow;
            globalThis.SpeechSynthesisUtterance = originalUtterance;
        }
    }

    // 3. ZONOS3 settings omitting penaSpeechRate and languageCode must NEVER pass NaN sampleRate to createBuffer!
    {
        let recordedSampleRate = null;
        const progressEvents = [];
        const speech = new PenaSpeech(() => {}, err => { throw err; }, p => progressEvents.push(p));
        speech.zonos = {
            speak: async () => ({ audio: new Float32Array(256), sampleRate: 44100 }),
            dispose() {}
        };
        speech.context = {
            currentTime: 0,
            destination: {},
            resume: async () => {},
            createBuffer: (_ch, _len, sr) => {
                recordedSampleRate = sr;
                assert.ok(Number.isFinite(sr) && sr > 0, `createBuffer sampleRate must be finite positive, got ${sr}`);
                return { duration: 0.1, copyToChannel() {} };
            },
            createBufferSource: () => ({ buffer: null, onended: null, connect() {}, start() {}, stop() {} }),
            close: async () => {}
        };
        speech.say('Testing missing rate.', { penaSpeech: 'zonos', penaZonosVoice: 'builtin-pena' });
        await speech.queue;
        assert.equal(recordedSampleRate, 44100);
        assert.ok(progressEvents.some(p => p.status === 'preparing'));
        assert.ok(progressEvents.some(p => p.status === 'ready'));
    }
});

test('Live Board Teaching v3 context recognition: king in center vs board center, castling denial, flanks, and zero patchwork across app & slides', () => {
    // 1. Trapping opponent's uncastled king in the center: neither slides nor app compileTeaching may draw d4-e5 Center or White King shelter.
    const trapFen = 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16';
    const trapText = 'Trap their uncastled king in the center with Nxg6! Playing Nxg6 controls f8 to prevent them from castling. Keeping their king trapped in the center lets you open lines and pile on before they ever reach safety!';
    const trapSlides = buildSentenceSlides(trapText, trapFen, { playerColor: 'w' });
    const trapCompiled = compileTeaching(trapText, trapFen, trapText, { rootColor: 'w' });

    const allSlideRegions = trapSlides.flatMap(s => s.references.regions || []);
    const allAppRegions = trapCompiled.cues.flatMap(c => c.references.regions || []);
    assert.ok(!allSlideRegions.some(r => r.label === 'Center' || r.label === 'King shelter' || /^Castle /i.test(r.label)),
        `Slides must not emit d4-e5 Center, King shelter, or Castle arrow here: ${JSON.stringify(allSlideRegions)}`);
    assert.ok(!allAppRegions.some(r => r.label === 'Center' || r.label === 'King shelter' || /^Castle /i.test(r.label)),
        `App compileTeaching must not emit d4-e5 Center, King shelter, or Castle arrow here: ${JSON.stringify(allAppRegions)}`);
    assert.ok(trapSlides[0].references.regions.some(r => r.label === 'King in center' && r.squares.includes('e8') && !r.squares.includes('d4')));
    assert.ok(trapSlides[1].references.squares.includes('f8') && !trapSlides[1].references.squares.includes('g1'));

    // 2. Endgame active king walk toward center still draws d4-e5 Active center + g2 highlight.
    const endgameFen = '8/5pk1/6p1/8/3P4/8/5PK1/8 w - - 0 40';
    const endgameSlides = buildSentenceSlides('In this king-and-pawn endgame, bring your king from g2 actively toward the center.', endgameFen, { playerColor: 'w' });
    assert.ok(endgameSlides[0].references.regions.some(r => r.label === 'Active center' && r.squares.includes('d4') && r.squares.includes('e5')));
    assert.ok(endgameSlides[0].references.squares.includes('g2'));

    // 3. Multi-square Center zone does NOT paint yellow square highlights over 3 of its 4 squares.
    const italianFen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const italianSlides = buildSentenceSlides('Develop your knight actively to c3 toward the center.', italianFen, { playerColor: 'w' });
    assert.ok(italianSlides[0].references.regions.some(r => r.label === 'Center' && r.squares.length === 4));
    assert.ok(italianSlides[0].references.squares.includes('c3'));
    assert.ok(!italianSlides[0].references.squares.includes('d4'), 'Multi-square Center zone must not pollute square highlights with yellow patchwork');

    // 4. Side-scoped kingside stays in target quadrant (never floods own king on g1) and wing pawn questions don't flood 32 squares.
    const flankFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 7';
    const flankSlides = buildSentenceSlides('Launch a pawn storm against their kingside while their bishop is far away.', flankFen, { playerColor: 'w' });
    const flankRegion = flankSlides[0].references.regions.find(r => r.label === 'Kingside');
    assert.ok(flankRegion && flankRegion.squares.includes('g8') && !flankRegion.squares.includes('g1'),
        `Their kingside should highlight Black quadrant only, got ${JSON.stringify(flankRegion)}`);

    const wingPawnSlides = buildSentenceSlides('Which exact kingside pawn will your king attack first?', '8/1P3pk1/6p1/8/8/6P1/5PK1/8 w - - 0 45', { playerColor: 'w' });
    assert.ok(!wingPawnSlides[0].references.regions.some(r => r.label === 'Kingside' && r.squares.length >= 16),
        'Mentioning "kingside pawn" must not paint a 32-square half-board Kingside region');
});

test('Explicit file, rank, back-rank, diagonal, and multi-file regions survive alongside arrows', () => {
    const cases = [
        {
            name: 'c-file + Ne2 + Rfc1',
            fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - - 0 15',
            text: 'Start with Ne2 (clears the c-file for your queen on c2), then improve your rook on f1 via Rfc1.',
            expectRegions: ['c-file'],
            expectArrows: ['c3-e2', 'f1-c1']
        },
        {
            name: 'open d-file + Rd1',
            fen: 'r1b1r1k1/1pq2pp1/4n2p/p3p3/P3B3/1PP2P2/4Q1PP/5RK1 w - - 1 20',
            text: 'Rd1 places your rook on the open d-file.',
            expectRegions: ['d-file'],
            expectArrows: ['f1-d1']
        },
        {
            name: '1st rank + Bd2',
            fen: 'r1bq1rk1/p4ppp/1ppp1n2/8/6P1/3QP3/PPB2P1P/R1B2RK1 w - - 0 13',
            text: 'Bd2 clears the 1st rank for your rook on a1.',
            expectRegions: ['Rank 1'],
            expectArrows: ['c1-d2']
        },
        {
            name: '7th rank + Re7',
            fen: '2r3k1/p4ppp/8/8/8/8/P4PPP/4R1K1 w - - 0 25',
            text: 'Re7 invades the 7th rank to attack the pawns.',
            expectRegions: ['Rank 7'],
            expectArrows: ['e1-e7']
        },
        {
            name: 'diagonal + Bb5',
            fen: 'r1bqkbnr/pp3ppp/2n5/2pp4/3P4/5N2/PPPN1PPP/R1BQKB1R w KQkq - 2 6',
            text: "Bb5 opens the a4-e8 diagonal against Black's king.",
            expectRegions: ['a4-e8'],
            expectArrows: ['f1-b5']
        },
        {
            name: 'back rank + Rxc8',
            fen: '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 w - - 0 24',
            text: "Rxc8 works because it trades off Black's attacking rook on c8 to stop the Rxc1+ back-rank mate threat.",
            expectRegions: ['Back rank'],
            expectArrows: ['c1-c8']
        },
        {
            name: 'multi-file e- and c-files',
            fen: 'r1bq1rk1/pp3ppp/2n2n2/3p4/8/2N2N2/PP2PPPP/R1BQ1RK1 w - - 0 10',
            text: 'White has open e- and c-files for the rooks.',
            expectRegions: ['e-file', 'c-file'],
            expectArrows: []
        }
    ];

    for(const tc of cases) {
        const slides = buildSentenceSlides(tc.text, tc.fen, { playerColor: 'w' });
        const regions = slides.flatMap(s => s.references.regions || []);
        const regionLabels = regions.map(r => r.label);
        const arrows = slides.flatMap(s => (s.references.arrows || []).map(a => `${a.from}-${a.to}`));
        for(const expected of tc.expectRegions) {
            const match = regions.find(r => r.label.toLowerCase() === expected.toLowerCase()
                || (expected === 'Rank 7' && /^7th rank$/i.test(r.label)));
            assert.ok(match, `${tc.name}: expected region ${expected}, got ${JSON.stringify(regionLabels)}`);
            if(expected === 'c-file') assert.equal(match.squares.length, 8);
            if(expected === 'Back rank') assert.ok(match.squares.includes('a1') && match.squares.includes('h1'));
        }
        for(const expectedArrow of tc.expectArrows) {
            assert.ok(arrows.includes(expectedArrow), `${tc.name}: expected arrow ${expectedArrow}, got ${JSON.stringify(arrows)}`);
        }
    }
});

test('Context-aware bare-square pawn-move arrow vs static square highlight disambiguation', () => {
    const minorityFen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';

    // 1. "Start with b5 (gains space on the b-file), then improve your rook on f1 via Rfc1."
    const planSlides = buildSentenceSlides(
        'Look at the board\'s main feature right now: controlling central space. Start with b5 (gains space on the b-file), then improve your rook on f1 via Rfc1.',
        minorityFen,
        { playerColor: 'w' }
    );
    const planArrows = planSlides.flatMap(s => (s.references.arrows || []).map(a => `${a.from}-${a.to}`));
    const planRegions = planSlides.flatMap(s => (s.references.regions || []).map(r => r.label));
    assert.ok(planArrows.includes('b4-b5'), `Expected pawn move arrow b4-b5, got ${JSON.stringify(planArrows)}`);
    assert.ok(planArrows.includes('f1-c1'), `Expected rook move arrow f1-c1, got ${JSON.stringify(planArrows)}`);
    assert.ok(planRegions.includes('b-file'), `Expected b-file region, got ${JSON.stringify(planRegions)}`);

    // 2. Static mention "guards b5" must NOT draw a phantom pawn move arrow b4-b5
    const staticSlides = buildSentenceSlides(
        'Your rook on f1 eyes the f-file while Black\'s pawn on c6 guards b5.',
        minorityFen,
        { playerColor: 'w' }
    );
    const staticArrows = staticSlides.flatMap(s => (s.references.arrows || []).map(a => `${a.from}-${a.to}`));
    assert.ok(!staticArrows.includes('b4-b5'), `Static "guards b5" must NOT emit b4-b5 arrow, got ${JSON.stringify(staticArrows)}`);

    // 3. Other natural pawn-move phrasings draw real move arrows
    const extraCases = [
        {
            fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
            text: 'Try e4 to challenge the center.',
            arrow: 'e2-e4'
        },
        {
            fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21',
            text: 'What if a5?',
            arrow: 'a4-a5'
        },
        {
            fen: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 7',
            text: 'Follow up with h3 (stops Bg4).',
            arrow: 'h2-h3'
        }
    ];
    for(const ec of extraCases) {
        const slides = buildSentenceSlides(ec.text, ec.fen, { playerColor: 'w' });
        const got = slides.flatMap(s => (s.references.arrows || []).map(a => `${a.from}-${a.to}`));
        assert.ok(got.includes(ec.arrow), `Expected ${ec.arrow} for "${ec.text}", got ${JSON.stringify(got)}`);
    }
});

test('English article "a" does not trigger spurious a-pawn or a-file highlights', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

    // 1. "Free its diagonal with a pawn break." must NOT highlight a2 or a-file, while keeping c1 diagonals.
    const bishopSlides = buildSentenceSlides(
        'Bishop on c1 cannot step anywhere safely on this turn. Free its diagonal with a pawn break.',
        startFen,
        { playerColor: 'w' }
    );
    const s2 = bishopSlides[1];
    assert.ok(!s2.references.squares.includes('a2'), `Spurious a2 highlight on "a pawn break": ${JSON.stringify(s2.references)}`);
    assert.ok(!s2.references.regions.some(r => /^a-file$/i.test(r.label)), `Spurious a-file region on "a pawn break": ${JSON.stringify(s2.references)}`);
    assert.ok(s2.references.regions.some(r => /Diagonal/i.test(r.label)), `Expected c1 diagonal region preserved: ${JSON.stringify(s2.references)}`);

    // 2. "Open a file first." and "pry open a file" must NOT emit a-file or a2.
    for (const txt of [
        'Rook on a1 cannot step anywhere safely on this turn. Open a file first.',
        'Use a pawn break to pry open a file before spending moves shifting the rook.'
    ]) {
        const slides = buildSentenceSlides(txt, startFen, { playerColor: 'w' });
        for (const s of slides) {
            assert.ok(!s.references.squares.includes('a2'), `${txt}: unexpected a2 in ${JSON.stringify(s.references)}`);
            assert.ok(!s.references.regions.some(r => /^a-file$/i.test(r.label)), `${txt}: unexpected a-file in ${JSON.stringify(s.references)}`);
        }
    }

    // 3. "Watch out, this drops a pawn." must NOT highlight a2.
    const dropsSlides = buildSentenceSlides('Watch out, this drops a pawn.', startFen, { playerColor: 'w' });
    assert.ok(!dropsSlides[0].references.squares.includes('a2'), `Unexpected a2 on "drops a pawn": ${JSON.stringify(dropsSlides[0].references)}`);

    // 4. Explicit "a-file", "a-pawn", and "c pawn" STILL highlight properly.
    const explicitA = buildSentenceSlides('Play d4 to open the a-file and advance your a-pawn.', startFen, { playerColor: 'w' });
    assert.ok(explicitA[0].references.regions.some(r => /^a-file$/i.test(r.label)), `Expected a-file region: ${JSON.stringify(explicitA[0].references)}`);
    assert.ok(explicitA[0].references.squares.includes('a2'), `Expected a2 for "a-pawn": ${JSON.stringify(explicitA[0].references)}`);

    const explicitC = buildSentenceSlides('Push the c pawn to challenge the center.', startFen, { playerColor: 'w' });
    assert.ok(explicitC[0].references.squares.includes('c2'), `Expected c2 for "c pawn": ${JSON.stringify(explicitC[0].references)}`);

    // 5. Endgame compound noun "a pawn break" must NOT highlight a lone unrelated pawn (h2).
    const lonePawnFen = '8/8/4k3/8/8/8/7P/4K3 w - - 0 1';
    const endgameSlides = buildSentenceSlides('Prepare a pawn break.', lonePawnFen, { playerColor: 'w' });
    assert.ok(!endgameSlides[0].references.squares.includes('h2'), `Unexpected h2 highlight on compound "a pawn break": ${JSON.stringify(endgameSlides[0].references)}`);
});
