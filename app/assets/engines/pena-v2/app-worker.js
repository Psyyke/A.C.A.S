import { LocalAI } from './local-ai.js';
import { englishCoachingInput, pcfCoachingInput } from './pcf-input.js';
import { inklingPrompt } from './inkling-layout.js';
import { defaultPenaPrompt, hasPromptOverrides, penaChatVoice, personaPrompt } from './prompt-overrides.js';
import { boardGroundingNotes, hypotheticalKnightNotes } from './coaching-policy.js';
import { styleCoachingMessages, coachingKeyPoint, coachStyleName, opensWithStockOpener, openerDecided, retryOpenerMessages,
    asksToRepeat, repeatsEarlier, repeatRetryNote } from './coach-style.js';
import { penaDefaults } from './preferences.js';
import { planEffort, escalation, ThoughtSplitter, SentenceChunker, CoachNotes, acknowledgement,
    ESCALATION_NOTE, STILL_READING, STILL_READING_AFTER_MS } from './inkling-effort.js';
import { ANSWER_PREFIX, END_MESSAGE, END_TURN, THINK_PREFIX, SentenceGate, cleanCoachAnswer, cleanEvidenceTalk, liveThinking, stripRefs } from './thought-injection.js';
import { factThought, questionThought, unseenMoveLead } from './fact-thought.js';
import { answerCheck, thoughtClaimNote } from './answer-patch.js';
import { lineIdeas } from './line-ideas.js';
import { createVerdictEngine } from './verdict-engine.js';
import { dropAnnouncedLabels } from './formatting.js';

// The worker prepares chess evidence. Only the native local server runs the model.
let CONTEXT = 8192;
const QUIET_HELLO_MS = 1500;
let runtime = null;
let active = null;
let requestRevision = 0;
let queue = Promise.resolve();
let loadedLora = null;
let serverModel = null;
let inkling = false;
let options = { thinkingTokens: 1536, effort: 'auto' };
// Characters per Inkling token for PCF prompts. Starts below the measured 1.62
// minimum so the first prompt fits, then follows the runtime's real counts.
let charsPerToken = 1.55;
// Live thought evidence needs the server's raw completion action. Older servers turn it off for the session.
let liveSupported = true;
let verdictEngine = null;

const thinkingTokensOf = value => Number.isSafeInteger(value) && value >= 64 && value <= 4096 ? value : options.thinkingTokens;
const temperatureOf = value => Number.isFinite(value) && value >= 0 && value <= 1.5 ? value : penaDefaults.penaTemperature;
const markup = /<\|[a-z_]+\|>|<\/?(?:think|analysis)>/i;
// Chat template tokens printed as text. Nothing after one belongs to the answer.
const chatMarkup = /<\|[a-z_]+\|>/i;
const cleanAnswerPunctuation = text => cleanEvidenceTalk(text).replace(/\s*—\s*/g, ', ')
    .replace(/(^|[.!?])\s*,\s*/g, '$1 ')
    .replace(/,\s*([.!?;:]|$)/g, '$1')
    .replace(/ {2,}/g, ' ').trim();

self.onmessage = ({ data }) => {
    if(data?.type === 'initialize') void initialize(data);
    else if(data?.type === 'converse') {
        cancelActive();
        const revision = requestRevision;
        queue = queue.then(() => {
            if(revision === requestRevision) return converse(data);
        }).catch(error => self.postMessage({ type: 'pena', mode: 'grounded', chatId: data.chatId,
            phase: 'failed', message: error?.message || String(error) }));
    } else if(data?.type === 'cancel') cancelActive();
    else if(data?.type === 'setup' || data?.type === 'cancelSetup') {
        // Status updates arrive through onStatus, so only failures need reporting here.
        runtime?.request(data.type).catch(error =>
            self.postMessage({ type: 'connection', state: 'offline', connected: runtime?.socket?.readyState === 1, setup: { error: error.message } }));
    }
};

function cancelActive() {
    requestRevision++;
    active?.controller.abort();
    active = null;
}

async function initialize(data) {
    options = { thinkingTokens: thinkingTokensOf(data.thinkingTokens), effort: data.effort || 'auto' };
    runtime?.close();
    runtime = new LocalAI({ port: data.port,
        onVersion: version => self.postMessage({ type: 'serverVersion', version }),
        onStatus: status => {
        if(status.state !== 'ready') {
            cancelActive();
            serverModel = null;
            self.postMessage({ ...status, type: 'connection' });
            return;
        }
        const identity = JSON.stringify([status.model, status.lora, status.context, status.capabilities]);
        if(identity === serverModel) return;
        cancelActive();
        serverModel = identity;
        CONTEXT = Number.isSafeInteger(status.context) && status.context >= 512 ? status.context : 8192;
        loadedLora = status.lora || null;
        inkling = status.capabilities?.inkling === true || /inkling/i.test(status.model || '');
        charsPerToken = 1.55;
        self.postMessage({ type: 'ready', canChat: true, model: status.model, lora: loadedLora, context: CONTEXT });
    } });
    runtime.connect();
}

// Every model reads the board as plain English, questions about earlier moves included. Only the optional LoRA
// was trained on PCF, so it alone keeps PCF.
const usesEnglishBoard = () => !loadedLora;

// Light evidence shrinks the budget, but never below what the current board itself needs.
function buildInput(message, maxPromptTokens) {
    if(usesEnglishBoard(message)) return englishCoachingInput(message.input, { history: message.history || [], playerColor: message.playerColor, inkling });
    const { share = 1, ...include } = message.evidence || {};
    const build = limit => pcfCoachingInput(message.input, { history: message.history || [], playerColor: message.playerColor, inkling, plain: true,
        serializePrompt: messages => promptText(messages),
        include, tokenCount: text => Math.ceil(text.length / charsPerToken), maxPromptTokens: limit });
    if(!(share > 0 && share < 1)) return build(maxPromptTokens);
    try { return build(Math.floor(maxPromptTokens * share)); }
    catch(error) { if(/Mandatory PCF/.test(error.message)) return build(maxPromptTokens); throw error; }
}

// Custom prompts change the prompt length, so the evidence budget shrinks by any extra they add.
function prepareInput(message, maxPromptTokens) {
    const overrides = message.prompt || {};
    const root = message.input.frames.find(frame => frame.id === 'root');
    const english = usesEnglishBoard(message);
    const reminder = english ? hypotheticalKnightNotes(root.fen, message.input.question)
        : boardGroundingNotes(root.fen, message.input.question);
    let input = buildInput(message, maxPromptTokens);
    const custom = hasPromptOverrides(overrides);
    const context = { style: message.style, english, automatic: Boolean(message.automatic), question: String(message.input.question || ''),
        hideMoves: Boolean(message.hideMoves), fen: root.fen, previousFen: message.history?.at(-1) || '', earlierFen: message.history?.at(-2) || '',
        moveGrade: String(message.moveGrade || '') };
    const restyle = messages => styleCoachingMessages(messages, { ...context, overrides, custom,
        moveRequested: Boolean(message.moveRequested), reminder, focus: String(message.focus || ''), recent: Array.isArray(message.recent) ? message.recent : [],
        avoid: Array.isArray(message.avoid) ? message.avoid.map(String).slice(0, 3) : [],
        pattern: String(message.pattern || '') });
    // The reply checks fall back to this point when they cut the model's version of it.
    const apply = built => ({ ...built, messages: restyle(built.messages), keyPoint: coachingKeyPoint(built.messages, context) });
    let styled = apply(input);
    const extra = Math.ceil((promptText(styled.messages).length - promptText(input.messages).length) / charsPerToken);
    if(extra > 0) styled = apply(buildInput(message, maxPromptTokens - extra));
    return styled;
}

// 1.55 chars per token is a cautious first guess. A crowded board can look too big for it, so the real count decides.
async function boardInput(message, maxPromptTokens, effort, signal) {
    try { return prepareInput(message, maxPromptTokens); }
    catch(error) {
        if(!/Mandatory PCF/.test(error.message)) throw error;
        let probe;
        try { probe = prepareInput(message, maxPromptTokens * 2); } catch { throw error; }
        const measured = await runtime.promptInfo(templateMessages(probe.messages), { enable_thinking: effort !== 'none' }, signal, effort);
        const ratio = 0.97 * promptText(probe.messages).length / measured.tokens;
        if(!(Number.isSafeInteger(measured.tokens) && measured.tokens > 0 && ratio > charsPerToken)) throw error;
        charsPerToken = ratio;
        return prepareInput(message, maxPromptTokens);
    }
}

function promptText(messages, effort = 'high') {
    return inkling ? inklingPrompt(messages, effort) : JSON.stringify(messages);
}

// Most GGUF templates accept one leading system message, not several.
function templateMessages(messages) {
    if(inkling) return messages;
    const leading = messages.findIndex(message => message.role !== 'system');
    const end = leading < 0 ? messages.length : leading;
    if(end < 2) return messages;
    return [{ role: 'system', content: messages.slice(0, end).map(message => message.content).join('\n\n') }, ...messages.slice(end)];
}

// With no board open there is no evidence, only the system prompt and the recent chat.
function plainInput(message) {
    const overrides = message.prompt || {};
    const custom = hasPromptOverrides(overrides);
    if(custom && /<\|[a-z_]+\|>/i.test(overrides.systemPrompt)) throw new Error('Custom Pena prompts cannot contain <|...|> chat markup.');
    const turns = (message.conversation || []).slice(-6).flatMap(({ player, pena }, index, history) =>
        [{ role: 'user', content: String(player) }, { role: 'assistant', content: dropAnnouncedLabels(String(pena), {
            previous: history.slice(0, index).map(turn => turn.pena), question: String(player)
        }).text }]);
    const question = { role: 'user', content: String(message.input?.question || '') };
    // Plain mode uses the displayed System prompt without any coaching additions.
    if(message.raw) {
        const system = custom ? overrides.systemPrompt.trim() : defaultPenaPrompt;
        return { messages: [{ role: 'system', content: system }, ...turns, question],
            references: [], legacyReferenceIds: [], schema: 'pena-plain-chat/1', pcf: { promptTokens: null } };
    }
    const system = custom ? personaPrompt(overrides.systemPrompt, { plain: true })
        : `${message.board ? 'A game is open, but this is small talk. Keep it short and leave the position alone.'
            : 'No board is open. Do not invent a position or engine numbers.'} ${penaChatVoice}`;
    const notes = String(message.notes || '').trim() ? [{ role: 'system', content: `${String(message.notes).trim()}\nAnswer questions about A.C.A.S from these notes and the player's words only. If they don't cover it, say you're not sure and point to the usage guide. No board is open, so you can't see the player's engine or profile settings, only your own. Never use square brackets.` }] : [];
    return { messages: [{ role: 'system', content: system }, ...notes, ...turns, question],
        references: [], legacyReferenceIds: [], schema: 'pena-plain-chat/1', pcf: { promptTokens: null } };
}

async function converse(message) {
    const controller = new AbortController();
    const { chatId } = message;
    active = { chatId, controller };
    const live = () => active?.controller === controller && !controller.signal.aborted;
    let input;
    const post = data => { if(live()) self.postMessage({ type: 'pena', mode: 'grounded', chatId, ...data,
        ...(data.phase === 'sentence' || data.phase === 'complete' ? { keyPoint: input?.keyPoint || '' } : {}),
        ...(data.phase === 'sentence' ? { inputSchema: input.schema,
            definedIds: [...input.references.map(ref => ref.id), ...input.legacyReferenceIds] } : {}) }); };
    const timers = [];
    try {
        if(!runtime || !serverModel) throw new Error('Start a model in the A.C.A.S local server first.');
        const automatic = Boolean(message.automatic);
        const thinkingTokens = thinkingTokensOf(message.thinkingTokens);
        // Chat without a board can run longer than a coaching answer, so it gets more room after thinking.
        const generated = Math.min(4096, Math.floor(CONTEXT / 2), thinkingTokens + (message.plain ? 768 : 256));
        const limits = { maxTokens: generated, context: CONTEXT, budget: thinkingTokens, hasEvidence: !message.plain };
        const maxPromptTokens = CONTEXT - generated - 1;
        const question = String(message.input?.question || '');
        let plan = planEffort(question, automatic ? 'none' : message.effort || options.effort, limits);
        if(message.raw && (message.effort || options.effort) === 'auto')
            plan = planEffort(question, 'low', limits);
        // Coaching small talk thinks lightly, and greetings not at all.
        if(message.plain && !message.raw && !automatic) {
            const auto = planEffort(question, 'auto', limits).effort;
            if(auto === 'none') plan = planEffort(question, 'none', limits);
            else if((message.effort || options.effort) === 'auto' && plan.effort !== 'low') plan = planEffort(question, 'low', limits);
        }
        const state = { firstToken: false };
        if(!automatic) {
            const hello = acknowledgement(question, plan.effort);
            if(hello) post({ phase: 'hello', text: hello });
            else timers.push(setTimeout(() => { if(!state.firstToken) post({ phase: 'hello', text: acknowledgement(question, 'medium') }); }, QUIET_HELLO_MS));
            timers.push(setTimeout(() => { if(!state.firstToken) post({ phase: 'hello', text: message.plain ? 'Still thinking, nearly there.' : STILL_READING }); }, STILL_READING_AFTER_MS));
        }
        input = message.plain ? plainInput(message) : await boardInput(message, maxPromptTokens, plan.effort, controller.signal);
        let result, measuredTokens = null;
        // Plain chat and the English board are ordinary text, so they must not recalibrate the PCF token ratio.
        const english = !message.plain && input.schema === 'pena-v2-english-coaching-input/1';
        const calibrate = !message.plain && !english;
        for(let attempt = 0; ; attempt++) {
            const measured = await runtime.promptInfo(templateMessages(input.messages),
                { enable_thinking: plan.effort !== 'none' }, controller.signal, plan.effort);
            if(!Number.isSafeInteger(measured.tokens) || measured.tokens < 1)
                throw new Error('The local model returned an invalid prompt token count.');
            measuredTokens = measured.tokens;
            if(measured.tokens > maxPromptTokens) {
                // The English board has nothing optional to drop, so a smaller rebuild cannot help.
                if(attempt >= 2 || english) throw new Error('Pena could not fit the position evidence into the context window.');
                if(calibrate) {
                    charsPerToken = Math.min(charsPerToken, 0.95 * promptText(input.messages).length / measured.tokens);
                    input = prepareInput(message, maxPromptTokens);
                } else {
                    input = plainInput({ ...message, conversation: attempt ? [] : (message.conversation || []).slice(-2) });
                }
                continue;
            }
            post({ phase: 'prefill', processed: 0, total: measuredTokens });
            const openerCheck = automatic && !message.plain && !message.raw && coachStyleName(message.style) === 'natural'
                && !hasPromptOverrides(message.prompt || {});
            const repeatCheck = !automatic && !message.plain && !message.raw && !asksToRepeat(question)
                ? repeatsEarlier(input.messages.findLast(item => item.role === 'assistant')?.content) : null;
            result = await respond(message, input, plan, { post, controller, state, maxPromptTokens, measuredTokens, calibrate,
                temperature: temperatureOf(message.temperature), restartOn: openerCheck ? opensWithStockOpener : repeatCheck });
            if(result.restart) {
                // Nothing was posted yet, so the listener only hears the second try. A repeated answer is asked
                // again without thinking, so the thoughts already shown aren't followed by a second set.
                const first = result;
                if(repeatCheck) plan = planEffort(question, 'none', limits);
                result = await respond(message, { ...input, messages: retryOpenerMessages(input.messages, repeatCheck ? repeatRetryNote : undefined) }, plan,
                    { post, controller, state, maxPromptTokens, measuredTokens, calibrate, temperature: temperatureOf(message.temperature) });
                result.tokens = (result.tokens || 0) + (first.tokens || 0);
                result.openerRetry = true;
            }
            if(!result.overflow) break;
            // The estimate undercounted. charsPerToken is now calibrated, so rebuild once smaller.
            if(attempt >= 2 || english) throw new Error('Pena could not fit the position evidence into the context window.');
            input = message.plain ? plainInput({ ...message, conversation: (message.conversation || []).slice(attempt ? -1 : -3) })
                : prepareInput(message, maxPromptTokens);
        }
        // Thinking harder doesn't cure a thinking loop, so one quick try with thinking off comes first.
        if(!result.cancelled && (result.emptyThinking || !String(result.answer || '').trim())) {
            const first = result;
            plan = { ...planEffort(question, 'none', limits), escalated: true,
                reason: `Retried without thinking: the ${plan.effort} attempt never reached an answer.` };
            result = await respond(message, input, plan, { post, controller, state, maxPromptTokens, measuredTokens, calibrate,
                temperature: Math.max(0.4, temperatureOf(message.temperature)) });
            if(result.overflow) throw new Error('Pena could not fit the position evidence into the context window.');
            result.tokens = (result.tokens || 0) + (first.tokens || 0);
            if(!result.cancelled && !String(result.answer || '').trim())
                throw new Error('Pena got stuck thinking and never reached an answer. Try asking again, or lower the thinking effort.');
        }
        const retry = !automatic && !message.raw && !plan.escalated && escalation(plan, result, limits);
        if(retry) {
            plan = { ...plan, ...retry };
            post({ phase: 'escalating', text: ESCALATION_NOTE, effort: plan.effort });
            const first = result;
            result = await respond(message, input, plan, { post, controller, state, maxPromptTokens, measuredTokens, calibrate, temperature: temperatureOf(message.temperature) });
            if(result.overflow) throw new Error('Pena could not fit the position evidence into the context window.');
            result.tokens += first.tokens;
        }
        if(result.cancelled) return;
        post({ phase: 'complete', raw: result.answer, tokens: result.tokens, promptTokens: result.promptTokens ?? measuredTokens,
            finishReason: result.finishReason, inputSchema: input.schema, effort: plan.effort, escalated: Boolean(plan.escalated),
            definedIds: [...input.references.map(ref => ref.id), ...input.legacyReferenceIds], checks: result.checks || [] });
    } catch(error) {
        if(controller.signal.aborted || error?.name === 'AbortError') return;
        post({ phase: 'failed', message: error?.message || String(error) });
    } finally {
        timers.forEach(clearTimeout);
        if(active?.controller === controller) active = null;
    }
}

// Inkling on the English board thinks with live evidence: rule-checked facts and engine reasons
// about the moves it imagines are added to its thinking as it goes. Automatic comments skip thinking,
// so a short fact thought stands in for it. Anything else streams as before.
async function respond(message, input, plan, context) {
    const rawCompletion = liveSupported && inkling && message.liveEvidence !== false
        && input.schema === 'pena-v2-english-coaching-input/1' && typeof runtime.createCompletion === 'function';
    const live = rawCompletion && plan.effort !== 'none';
    const facts = rawCompletion && plan.effort === 'none' && (!message.automatic || Boolean(input.keyPoint))
        && !hasPromptOverrides(message.prompt || {});
    if(!live && !facts) return generate(input, plan, { ...context, raw: Boolean(message.raw) });
    try { return await (live ? liveGenerate : factGenerate)(message, input, plan, context); }
    catch(error) {
        if(context.controller.signal.aborted || context.state.firstToken
            || !/Unknown AI action|Unsupported completion option|returned no prompt/i.test(String(error?.message || error))) throw error;
        liveSupported = false;
        return generate(input, plan, context);
    }
}

// A typed question starts its thinking from rule-checked facts about what it names, the last move,
// what the best line is for, and what Pena already said at this position, so it answers the new question from the real board.
function typedQuestionThought(message, messages, fen) {
    const previous = messages.findLast(item => item.role === 'assistant')?.content || '';
    const lines = (message.input.references || []).filter(ref => ref.kind === 'lc0-line' && Array.isArray(ref.data?.moves));
    const best = lines.find(ref => ref.data.preferred) || lines[0];
    const ideas = lineIdeas({ fen, moves: best?.data.moves || [], playerColor: message.playerColor, said: previous,
        nameMoves: !message.hideMoves || Boolean(message.moveRequested) });
    return questionThought({ fen, beforeFen: message.history?.at(-1) || '', playerColor: message.playerColor,
        question: String(message.input?.question || ''), previous, ideas });
}

// What the answer checks need to read a sentence against the right boards.
const claimOptions = (message, fen) => ({ fen, beforeFen: message.history?.at(-1) || '', playerColor: message.playerColor,
    question: String(message.input?.question || '') });

// The reply a typed follow-up must not say again. Asking for a repeat or recap is the exception.
const followUpEarlier = (message, messages) => message.automatic || asksToRepeat(String(message.input?.question || '')) ? ''
    : messages.findLast(item => item.role === 'assistant')?.content || '';

const typedAnswerLead = (message, fen) => message.automatic ? ''
    : unseenMoveLead({ fen, beforeFen: message.history?.at(-1) || '', question: String(message.input?.question || '') });

async function liveGenerate(message, input, plan, { post, controller, state, measuredTokens, temperature = 0, restartOn = null }) {
    const done = new AbortController();
    const signal = AbortSignal.any([controller.signal, done.signal]);
    const messages = templateMessages(input.messages).map(({ role, content }) => ({ role, content }));
    const template = await runtime.promptInfo(messages, { enable_thinking: true }, signal, plan.effort, { includePrompt: true });
    if(typeof template?.prompt !== 'string' || !template.prompt) throw new Error('The local server returned no prompt for live evidence.');
    verdictEngine ??= createVerdictEngine();
    const root = message.input.frames.find(frame => frame.id === 'root');
    const visible = new SentenceChunker(), answerSentences = new SentenceChunker(), notes = new CoachNotes();
    const lead = typedAnswerLead(message, root.fen);
    let answerText = '', streaming = true, opening = '', openingChecked = !restartOn || Boolean(lead);
    // The first sentence waits until it is known not to restate the last reply.
    const answerDelta = delta => {
        if(!openingChecked) {
            opening += delta;
            if(!(restartOn.decided || openerDecided)(opening.trimStart())) return;
            openingChecked = true;
            if(restartOn(opening.trimStart())) { done.abort(); return; }
            delta = opening;
        }
        answerText += delta;
        sentences();
    };
    const thought = text => {
        post({ phase: 'thought', text });
        for(const sentence of visible.push(text)) {
            const note = notes.push(sentence);
            if(note) post({ phase: 'note', text: note });
        }
    };
    const sentences = (final = false) => {
        for(const sentence of answerSentences.push(answerText, final)) {
            if(!streaming) break;
            if(markup.test(sentence) || /\[[^\]\n]+\]/.test(stripRefs(sentence))) { streaming = false; break; }
            const clean = cleanAnswerPunctuation(cleanCoachAnswer(sentence));
            if(clean) post({ phase: 'sentence', text: clean });
        }
        answerText = '';
    };
    let result;
    try { result = await liveThinking({
        complete: options => runtime.createCompletion({ ...options, cache_prompt: true, return_tokens: true }),
        prompt: template.prompt, rootFen: root.fen, question: String(message.input?.question || ''),
        history: message.history || [], promptText: messages.map(item => item.content).join('\n'),
        seed: message.automatic ? '' : typedQuestionThought(message, messages, root.fen), lead,
        engine: verdictEngine, thinkBudget: plan.reasoningBudget,
        answerBudget: Math.max(256, plan.maxTokens - plan.reasoningBudget), room: CONTEXT - measuredTokens - 8,
        temperature, seed: temperature > 0 ? Math.floor(Math.random() * 2147480000) : 42,
        nameMoves: !message.hideMoves || Boolean(message.moveRequested), signal,
        checkAnswer: answerCheck(claimOptions(message, root.fen), followUpEarlier(message, messages)),
        checkThought: sentence => thoughtClaimNote(sentence, claimOptions(message, root.fen)),
        onFirstToken: () => {
            state.firstToken = true;
            if(measuredTokens > 0) post({ phase: 'prefill', processed: measuredTokens, total: measuredTokens });
        },
        onThought: thought,
        onCheck: note => post({ phase: 'check', text: note }),
        onAnswer: answerDelta
    }); } catch(error) {
        if(done.signal.aborted && !controller.signal.aborted) return { restart: true, answer: '', tokens: 0 };
        throw error;
    }
    if(!openingChecked && opening.trim()) {
        if(restartOn(opening.trimStart())) return { restart: true, answer: '', tokens: result.tokens };
        openingChecked = true;
        answerText += opening;
    }
    for(const sentence of visible.push('', true)) {
        const note = notes.push(sentence);
        if(note) post({ phase: 'note', text: note });
    }
    sentences(true);
    return { answer: cleanAnswerPunctuation(result.answer), finishReason: result.finishReason, promptTokens: measuredTokens,
        tokens: result.tokens, checks: result.checks, cancelled: controller.signal.aborted };
}

// The model only writes the answer. Its thinking block already holds rule-checked facts about the
// squares and moves in the key point, read from the player's side. A sentence that still gets the board
// wrong is cut and written again with a correction added to that thinking.
async function factGenerate(message, input, plan, { post, controller, state, measuredTokens, temperature = 0, restartOn = null }) {
    const signal = controller.signal;
    const messages = templateMessages(input.messages).map(({ role, content }) => ({ role, content }));
    const template = await runtime.promptInfo(messages, { enable_thinking: false }, signal, 'none', { includePrompt: true });
    if(typeof template?.prompt !== 'string' || !template.prompt) throw new Error('The local server returned no prompt for the fact thought.');
    const root = message.input.frames.find(frame => frame.id === 'root');
    let thought = message.automatic
        ? factThought({ fen: root.fen, beforeFen: message.history?.at(-1) || '', playerColor: message.playerColor, keyPoint: input.keyPoint })
        : typedQuestionThought(message, messages, root.fen);
    const lead = typedAnswerLead(message, root.fen);
    const gate = new SentenceGate(answerCheck(claimOptions(message, root.fen), followUpEarlier(message, messages)), { from: lead.length });
    const answerSentences = new SentenceChunker();
    let text = lead, shown = lead, unsent = lead, tokens = 0, finishReason = 'stop', streaming = true, restart = false,
        openerChecked = !restartOn || Boolean(lead);
    // Posts the sentences that passed the board checks, or returns the wrong one to rewrite.
    const release = (final = false) => {
        const { out, patch } = gate.push(text, final);
        shown += out;
        for(const sentence of answerSentences.push(unsent + out, final && !patch)) {
            if(!streaming) break;
            if(/\[[^\]\n]+\]/.test(stripRefs(sentence))) { streaming = false; break; }
            const clean = cleanAnswerPunctuation(cleanCoachAnswer(sentence));
            if(clean) post({ phase: 'sentence', text: clean });
        }
        unsent = '';
        return patch;
    };
    const seed = temperature > 0 ? Math.floor(Math.random() * 2147480000) : 42;
    while(true) {
        const done = new AbortController();
        let patch = null;
        const onData = event => {
            if(done.signal.aborted) return;
            if(!state.firstToken) {
                state.firstToken = true;
                if(measuredTokens > 0) post({ phase: 'prefill', processed: measuredTokens, total: measuredTokens });
            }
            const ids = event.tokens || [];
            tokens += Math.max(1, ids.length);
            if(ids.includes(END_MESSAGE) || ids.includes(END_TURN)) { done.abort(); return; }
            text += event.content || '';
            const at = text.search(chatMarkup);
            if(at >= 0) { text = text.slice(0, at); done.abort(); }
            if(event.stop && event.stop_type === 'limit') finishReason = 'length';
            if(!openerChecked) {
                const start = text.trimStart();
                if(!done.signal.aborted && !event.stop && !(restartOn.decided || openerDecided)(start)) return;
                openerChecked = true;
                // Nothing was spoken yet, so a stock opener can still be retried quietly.
                if(restartOn(start)) { restart = true; done.abort(); return; }
            }
            patch = release();
            if(patch) done.abort();
        };
        try {
            await runtime.createCompletion({ prompt: template.prompt + THINK_PREFIX + thought + ANSWER_PREFIX + text,
                n_predict: Math.max(16, Math.min(plan.maxTokens, CONTEXT - measuredTokens - Math.ceil((thought.length + text.length) / 2) - 16)),
                temperature, seed, cache_prompt: true, return_tokens: true,
                signal: AbortSignal.any([signal, done.signal]), onData });
        } catch(error) {
            if(signal.aborted) return { cancelled: true, answer: cleanAnswerPunctuation(shown), tokens };
            if(!done.signal.aborted) throw error;
        }
        if(!openerChecked) {
            if(restartOn(text.trimStart())) restart = true;
            openerChecked = true;
        }
        if(restart) return { restart: true, answer: '', tokens };
        patch ??= release(true);
        if(!patch) break;
        text = text.slice(0, patch.at);
        thought += `\n[Rule-checked, current board. ${patch.note}]`;
    }
    return { answer: cleanAnswerPunctuation(cleanCoachAnswer(shown.trim())), finishReason, promptTokens: measuredTokens, tokens,
        patches: gate.patched, cancelled: false };
}

async function generate(input, plan, { post, controller, state, maxPromptTokens, measuredTokens, calibrate = true, temperature = 0, raw = false, restartOn = null }) {
    const clean = raw ? text => text.trim() : cleanAnswerPunctuation;
    const promptChars = promptText(input.messages, plan.effort).length;
    const known = new Set([...input.references.map(ref => ref.id), ...input.legacyReferenceIds]);
    const visible = new ThoughtSplitter(), thoughtSentences = new SentenceChunker(), answerSentences = new SentenceChunker();
    const notes = new CoachNotes();
    const overflow = new AbortController(), stall = new AbortController(), restart = new AbortController();
    const signal = AbortSignal.any([controller.signal, overflow.signal, stall.signal, restart.signal]);
    let openerChecked = !restartOn;
    let finishReason = null, promptTokens = null, tokens = 0, answerSeen = 0, streaming = true, lastPrefill = 0, prefillFinished = false;
    // Inkling can reopen its thinking block, and each block gets a fresh budget, or with thinking off it
    // prints the chat markup as text over and over. Neither ever reaches an answer, so both stop early.
    const thinkLimit = plan.effort === 'none' ? 64 : plan.reasoningBudget + 96;
    let thinking = 0, cut = null;
    const thought = text => {
        post({ phase: 'thought', text });
        if(raw) return;
        for(const sentence of thoughtSentences.push(text)) {
            const note = notes.push(sentence);
            if(note) post({ phase: 'note', text: note });
        }
    };
    // Only complete, markup-free sentences citing defined evidence are streamed.
    // The first bad sentence stops streaming; the final answer is still checked in full.
    const sentences = (text, final = false) => {
        for(const sentence of answerSentences.push(text.slice(answerSeen), final)) {
            if(!streaming) break;
            if(markup.test(sentence) || !raw && [...sentence.matchAll(/\[([^\]\n]+)\]/g)].some(match => !known.has(match[1]))) streaming = false;
            else post({ phase: 'sentence', text: clean(sentence) });
        }
        answerSeen = text.length;
    };
    try {
        await runtime.createChatCompletion({
            messages: templateMessages(input.messages).map(({ role, content }) => ({ role, content })),
            temperature, seed: temperature > 0 ? -1 : 42,
            max_tokens: plan.effort === 'none' ? Math.min(plan.maxTokens, plan.reasoningBudget + 512) : plan.maxTokens,
            reasoning_effort: plan.effort, reasoning_budget_tokens: plan.effort === 'none' ? 0 : plan.reasoningBudget,
            chat_template_kwargs: { enable_thinking: plan.effort !== 'none' },
            cache_prompt: true, stream: true, return_progress: true, abortSignal: signal,
            onData: chunk => {
                if(signal.aborted) return;
                const progress = chunk.prompt_progress;
                if(progress?.total > 0) {
                    if(promptTokens === null) {
                        promptTokens = progress.total;
                        if(calibrate) charsPerToken = Math.max(1, 0.97 * promptChars / progress.total);
                        if(progress.total > maxPromptTokens + 64) { overflow.abort(); return; }
                    }
                    const now = Date.now();
                    if(now - lastPrefill > 250 || progress.processed >= progress.total) {
                        lastPrefill = now;
                        post({ phase: 'prefill', processed: progress.processed, total: progress.total });
                        prefillFinished = progress.processed >= progress.total;
                    }
                }
                const choice = chunk.choices?.[0], delta = choice?.delta || {};
                if(delta.reasoning_content || delta.content) {
                    if(!prefillFinished && measuredTokens > 0) {
                        post({ phase: 'prefill', processed: measuredTokens, total: measuredTokens });
                        prefillFinished = true;
                    }
                    state.firstToken = true;
                    tokens++;
                }
                if(delta.reasoning_content) {
                    thought(delta.reasoning_content);
                    thinking++;
                }
                if(delta.content) {
                    const before = visible.thoughts.length;
                    const text = visible.push(delta.content);
                    if(visible.thoughts.length > before) {
                        thought(visible.thoughts.slice(before));
                        thinking++;
                    }
                    const at = text.search(chatMarkup);
                    if(!openerChecked && !visible.hidden) {
                        const start = (at >= 0 ? text.slice(0, at) : text).trimStart();
                        if(at >= 0 || (restartOn.decided || openerDecided)(start)) {
                            openerChecked = true;
                            if(restartOn(start)) { restart.abort(); return; }
                        }
                    }
                    if(at >= 0) {
                        cut = text.slice(0, at);
                        sentences(cut);
                        stall.abort();
                        return;
                    }
                    if(!visible.hidden) sentences(text);
                }
                if(thinking > thinkLimit && !visible.text.trim()) { stall.abort(); return; }
                finishReason = choice?.finish_reason || finishReason;
            }
        });
    } catch(error) {
        if(overflow.signal.aborted && !controller.signal.aborted) return { overflow: true };
        if(restart.signal.aborted && !controller.signal.aborted) return { restart: true, answer: '', tokens };
        // The server can refuse an oversized prompt before any progress arrives, and it says how big it was.
        const message = String(error?.message || error);
        if(!controller.signal.aborted && /exceeds the available context size|exceed_context_size/i.test(message)) {
            const counted = Number(error?.n_prompt_tokens || message.match(/request \((\d+) tokens\)/)?.[1]);
            if(calibrate && counted > 0) charsPerToken = Math.max(1, Math.min(charsPerToken, 0.97 * promptChars / counted));
            else if(calibrate) charsPerToken = Math.max(1, charsPerToken * 0.7);
            return { overflow: true };
        }
        if(controller.signal.aborted || !stall.signal.aborted && error?.name === 'AbortError')
            return { cancelled: true, answer: clean(visible.text), tokens };
        // The server says the same thing when thinking used every token and nothing was left to say.
        if(error?.code === 'NO_VISIBLE_ANSWER' || /no visible final answer/i.test(message))
            return { emptyThinking: true, answer: '', tokens, finishReason: error?.finishReason || 'length' };
        if(!stall.signal.aborted) throw error;
    }
    if(overflow.signal.aborted && !controller.signal.aborted) return { overflow: true };
    if(restart.signal.aborted && !controller.signal.aborted) return { restart: true, answer: '', tokens };
    const full = cut ?? visible.push('', true), at = full.search(chatMarkup);
    const answer = clean(at >= 0 ? full.slice(0, at) : full);
    for(const sentence of thoughtSentences.push('', true)) {
        const note = notes.push(sentence);
        if(note) post({ phase: 'note', text: note });
    }
    if(stall.signal.aborted && !answer.trim()) return { emptyThinking: true, answer: '', tokens, finishReason: 'loop' };
    sentences(answer, true);
    return { answer, finishReason: stall.signal.aborted ? 'stop' : finishReason, promptTokens, tokens, cancelled: controller.signal.aborted };
}
