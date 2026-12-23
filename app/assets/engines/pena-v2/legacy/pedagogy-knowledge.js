// Classical chess pedagogy, beginner scaffolding & analogies,
// positional imbalance & trade rules, prophylaxis & real-time habits,
// misconception taxonomy, Coaching Habit rules, and Inner Game principles
// synthesized for Pena's runtime brain. Zero dependencies; pure ESM.

export const ELO_BANDS = Object.freeze(['0-600', '600-1000', '1000-1300', '1300-1600']);

export const DEFAULT_ELO_BAND = '600-1000';

export function normalizeEloBand(input) {
    if(typeof input === 'number' && Number.isFinite(input)) {
        if(input < 600) return '0-600';
        if(input < 1000) return '600-1000';
        if(input < 1300) return '1000-1300';
        return '1300-1600';
    }
    if(typeof input === 'string') {
        const trimmed = input.trim().replace(/[\u2013\u2014]/g, '-');
        if(ELO_BANDS.includes(trimmed)) return trimmed;
        const strippedPlus = trimmed.replace(/\+$/, '');
        if(ELO_BANDS.includes(strippedPlus)) return strippedPlus;
        if(/^(?:1300|1400|1500|1600)\+$/.test(trimmed)) return '1300-1600';
        const parsed = Number(strippedPlus);
        if(Number.isFinite(parsed) && strippedPlus.length > 0) return normalizeEloBand(parsed);
        const rangeMatch = trimmed.match(/^(\d{3,4})\s*-\s*(\d{3,4})\+?$/);
        if(rangeMatch) {
            const hi = Number(rangeMatch[2]);
            if(hi <= 600) return '0-600';
            if(hi <= 1000) return '600-1000';
            if(hi <= 1300) return '1000-1300';
            return '1300-1600';
        }
    }
    return DEFAULT_ELO_BAND;
}

export const ELO_CURRICULUM = Object.freeze({
    '0-600': Object.freeze({
        eloBand: '0-600',
        label: 'Foundation & Board Safety',
        prioritySkills: Object.freeze([
            'Check what the opponent\'s last move directly attacks before choosing a move',
            'Keep pieces defended and choose free or winning captures using basic piece values',
            'Verify check escapes (move king, block, or capture) and avoid accidental stalemate',
            'Put a pawn in the center, develop knights and bishops off the back rank, and castle early',
            'Deliver basic lone-king mates with two rooks or queen plus king teamwork'
        ]),
        allowedConcepts: Object.freeze([
            'hanging-piece',
            'safe-capture',
            'mate-in-1',
            'early-mate-defense',
            'basic-fork',
            'castle-early',
            'develop-team',
            'avoid-stalemate',
            'ladder-mate',
            'queen-king-mate',
            'pawn-promotion'
        ]),
        avoidJargon: Object.freeze([
            'zugzwang',
            'zwischenzug',
            'opposition',
            'prophylaxis',
            'fianchetto',
            'lucena',
            'philidor',
            'overloading',
            'hypermodern',
            'pawn structure theory',
            'imbalances',
            'triangulation'
        ]),
        checklistCues: Object.freeze([
            'Is my king safe from check or mate next turn?',
            'Did their last move leave one of my pieces attacked or one of theirs undefended?',
            'Is the square I am moving to guarded by an enemy piece?',
            'If they only have a king left, does my move either give check or leave a legal square?'
        ]),
        coachingFocus: 'Eliminate one-move piece drops, spot immediate threats, bring out the whole team, and finish simple mates cleanly without stalemate.',
        maxWords: 24
    }),
    '600-1000': Object.freeze({
        eloBand: '600-1000',
        label: 'Tactical Awareness & Opening Discipline',
        prioritySkills: Object.freeze([
            'Scan checks, captures, and direct threats for both sides on every turn',
            'Pause before moving to check both what the departing square guarded and whether the landing square is safe',
            'Execute and defend 1-to-2-move forks, pins, skewers, discovered attacks, and back-rank mates',
            'Follow clear opening habits in open positions: center pawns, minor pieces out, castle early, keep the queen safe',
            'Use simple trading judgment (swap pieces when ahead, keep pieces when behind) and activate the king in endgames'
        ]),
        allowedConcepts: Object.freeze([
            'checks-captures-threats',
            'from-to-safety-check',
            'fork',
            'pin',
            'skewer',
            'discovered-attack',
            'double-check',
            'removing-the-guard',
            'back-rank-mate',
            'center-control',
            'piece-harmony',
            'improve-worst-piece',
            'open-file-rook',
            'active-endgame-king',
            'rule-of-the-square',
            'simplification-when-ahead'
        ]),
        avoidJargon: Object.freeze([
            'zwischenzug',
            'distant opposition',
            'diagonal opposition',
            'corresponding squares',
            'saavedra',
            'triangulation',
            'double-fianchetto',
            'bishop and knight mate'
        ]),
        checklistCues: Object.freeze([
            'What are all of their threats after that move, not just the first one?',
            'Before moving, what did my piece guard on its old square, and is the new square safe?',
            'Are there any forcing checks, captures, forks, pins, or back-rank threats?',
            'Which piece has the least room right now and needs to join the game?'
        ]),
        coachingFocus: 'Build reliable two-sided blunder checks, spot two-move tactics and their defenses, coordinate pieces toward one target, and lead with the king in endgames.',
        maxWords: 28
    }),
    '1000-1300': Object.freeze({
        eloBand: '1000-1300',
        label: 'Targeted Planning & Structural Links',
        prioritySkills: Object.freeze([
            'Check opponent forcing replies at the end of every calculated line before committing',
            'Calculate one ply past apparent recaptures to spot deflections, decoys, and clearance tactics',
            'Build plans from concrete board features: weak pawns, outposts, open files, and uncastled kings',
            'Judge trades by what remains on the board rather than automatic equal swaps',
            'Convert advantages cleanly with opposition, rooks behind passed pawns, and timely simplification'
        ]),
        allowedConcepts: Object.freeze([
            'deflection',
            'decoy',
            'line-clearance',
            'square-clearance',
            'perpetual-check',
            'smothered-mate',
            'underpromotion',
            'pawn-breakthrough',
            'outpost',
            'weak-color-complex',
            'pawn-chain-base',
            'isolated-pawn',
            'backward-pawn',
            'seventh-rank-rook',
            'rook-lift',
            'rook-behind-passer',
            'direct-opposition',
            'prophylaxis',
            'tension-management'
        ]),
        avoidJargon: Object.freeze([
            'bishop and knight mate',
            'hypermodern double-fianchetto',
            'tablebase fortress',
            'triangulation theory',
            'deep engine novelty'
        ]),
        checklistCues: Object.freeze([
            'Why did they play their last move, and is the threat real or a phantom?',
            'At the end of my planned sequence, what checks or captures do they have?',
            'Which sector (center, kingside, queenside) do my pawns and pieces actually point toward?',
            'Does this trade or pawn move improve my remaining pieces or help theirs?'
        ]),
        coachingFocus: 'Connect opening structure to middlegame targets, pause for opponent intent and end-of-line checks, and convert endgames with active kings and rooks behind passers.',
        maxWords: 32
    }),
    '1300-1600': Object.freeze({
        eloBand: '1300-1600',
        label: 'Imbalance Mastery & Practical Conversion',
        prioritySkills: Object.freeze([
            'Balance general positional rules with concrete tactical exceptions',
            'Match tempo to the advantage: strike urgently with temporary leads, squeeze calmly with permanent ones',
            'Deploy advanced tactical disruptors (zwischenzug, overloading, zugzwang) and layered combinations',
            'Steer minor-piece and pawn structures to favor your remaining army (open board for bishops, closed outposts for knights)',
            'Convert and defend rook and pawn endgames cleanly (Philidor, Lucena, distant opposition, neutralizing counterplay)'
        ]),
        allowedConcepts: Object.freeze([
            'zugzwang',
            'zwischenzug',
            'overloading',
            'desperado',
            'bishop-pair',
            'good-vs-bad-bishop',
            'opposite-colored-bishops',
            'static-vs-dynamic',
            'exchange-imbalance',
            'blockade-before-attack',
            'active-material-return',
            'philidor-defense',
            'lucena-bridge',
            'distant-opposition',
            'outside-passed-pawn',
            'counterplay-suppression'
        ]),
        avoidJargon: Object.freeze([
            'bishop and knight mate',
            '20-move engine memorization',
            '6-piece tablebase minutiae'
        ]),
        checklistCues: Object.freeze([
            'Is my edge temporary (time/king exposure) or permanent (structure/space/pieces)?',
            'What is their single best source of counterplay, and how do I shut it down first?',
            'Before simplifying, which remaining minor piece or rook actually wants that pawn layout?',
            'Have I checked for an in-between move or active defense before rejecting a sharp line?'
        ]),
        coachingFocus: 'Synthesize imbalances, manage static vs. dynamic tempo, suppress counterplay when ahead, and stay calm and accurate in endgame conversion.',
        maxWords: 36
    })
});

export const MISCONCEPTION_TAXONOMY = Object.freeze({
    'loose-pieces': Object.freeze({
        id: 'loose-pieces',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Undefended or Loose Pieces',
        plainCoachHint: 'Check whether the landing square allows a winning capture or leaves a teammate unguarded.',
        socraticNudge: 'Before landing there, which opponent pieces can hit that square or anything you left behind?',
        habitReframe: 'Wanting to act fast is natural; try a one-second scan of the landing square and any unguarded teammate before moving.'
    }),
    'missed-checks': Object.freeze({
        id: 'missed-checks',
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300']),
        label: 'Missed Forcing Checks',
        plainCoachHint: 'A forcing check was available that restricts their replies before they can regroup.',
        socraticNudge: 'Before choosing a quiet move, what legal checks do you have—even ones that look bold at first glance?',
        habitReframe: 'Quiet moves feel safe, yet scanning every legal check first often uncovers a clean forcing gain.'
    }),
    'early-queen': Object.freeze({
        id: 'early-queen',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Premature Queen Excursion',
        plainCoachHint: 'Bringing the queen out before knights and bishops gives the opponent free developing moves while chasing her.',
        socraticNudge: 'Which minor pieces are still waiting on your back rank to back up an attack?',
        habitReframe: 'Looking for fast pressure with the queen makes sense; bringing two or three minor pieces out first makes her strike far stronger.'
    }),
    'hope-chess': Object.freeze({
        id: 'hope-chess',
        eloBands: Object.freeze(['600-1000', '1000-1300']),
        label: 'Hope-Chess One-Move Threat',
        plainCoachHint: 'A threat that only works if the opponent overlooks it often leaves your own pieces misplaced once they step aside.',
        socraticNudge: 'Assume they spot your threat and play their best reply—is your position still better afterward?',
        habitReframe: 'Creating threats feels proactive; aim for threats that still improve your squares even when the opponent answers cleanly.'
    }),
    'king-shield-weakening': Object.freeze({
        id: 'king-shield-weakening',
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300']),
        label: 'Weakening the King\'s Pawn Shield',
        plainCoachHint: 'Pushing pawns directly in front of your king opens diagonals and target squares they can aim at later.',
        socraticNudge: 'What diagonal or square around your king becomes permanently open once that pawn moves forward?',
        habitReframe: 'Chasing an enemy piece feels tidy, yet keeping the king\'s pawns intact usually makes defense far simpler.'
    }),
    'ignored-opponent-intent': Object.freeze({
        id: 'ignored-opponent-intent',
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300', '1300-1600']),
        label: 'Ignoring Opponent\'s Last-Move Intent',
        plainCoachHint: 'Focusing only on your own plan lets the opponent\'s immediate threat or central break land unchallenged.',
        socraticNudge: 'Pause your own plan for one second—what is their last move directly aiming at next turn?',
        habitReframe: 'Staying committed to your idea is good, as long as you pair it with a quick read of what their latest move threatens.'
    }),
    'bad-trade': Object.freeze({
        id: 'bad-trade',
        eloBands: Object.freeze(['600-1000', '1000-1300', '1300-1600']),
        label: 'Unfavorable or Aimless Piece Trade',
        plainCoachHint: 'Swapping off an active piece for a passive one—or trading into a losing exchange—helps the opponent\'s remaining army.',
        socraticNudge: 'Look at what stays on the board after this swap—who benefits more once those pieces come off?',
        habitReframe: 'Clearing pieces feels clean, so pause to name one concrete gain the trade leaves you with before taking.'
    }),
    'premature-flank-push': Object.freeze({
        id: 'premature-flank-push',
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300']),
        label: 'Unprovoked Early Flank Pawn Push',
        plainCoachHint: 'Pushing edge pawns while minor pieces are still undeveloped spends opening time and leaves holes behind the pawn.',
        socraticNudge: 'Which undeveloped piece could enter the fight right now instead of pushing an edge pawn?',
        habitReframe: 'Making a quiet waiting move feels safe; spending that turn on an undeveloped minor piece or castling pays off faster.'
    }),
    'blocked-development': Object.freeze({
        id: 'blocked-development',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Self-Blocked Development',
        plainCoachHint: 'Parking a piece in front of an unmoved center pawn or closing in a bishop slows down the rest of your army.',
        socraticNudge: 'Check whose path that square crosses—does it block a center pawn or trap a bishop behind it?',
        habitReframe: 'Getting a piece off the back rank is the right instinct; pick a square that leaves roads open for its teammates.'
    }),
    'passive-drift': Object.freeze({
        id: 'passive-drift',
        eloBands: Object.freeze(['600-1000', '1000-1300', '1300-1600']),
        label: 'Planless Shuffling & Passive Drift',
        plainCoachHint: 'Shuffling pieces back and forth without a target hands the initiative over to the opponent.',
        socraticNudge: 'What kind of position are you aiming for here, and which quiet piece is doing the least to help?',
        habitReframe: 'When nothing looks forcing, pick your least active piece and give it a clearer square instead of marking time.'
    }),
    'tunnel-vision-attack': Object.freeze({
        id: 'tunnel-vision-attack',
        eloBands: Object.freeze(['600-1000', '1000-1300', '1300-1600']),
        label: 'Tunnel-Vision Flank Attack',
        plainCoachHint: 'Throwing pieces at the enemy king while the center is open or your army is half-developed invites a sharp counterstrike.',
        socraticNudge: 'Is the center stable enough for a wing attack, and what counterplay does your opponent have there?',
        habitReframe: 'Going for the king shows great fighting spirit; bring the full team out and lock down the center first so the attack sticks.'
    }),
    'endgame-passive-king': Object.freeze({
        id: 'endgame-passive-king',
        eloBands: Object.freeze(['600-1000', '1000-1300', '1300-1600']),
        label: 'Passive King in the Endgame',
        plainCoachHint: 'Once queens are gone, the king stops hiding and becomes an active fighting piece that needs to march toward the center.',
        socraticNudge: 'With danger to your king reduced, how quickly can it step toward the center or escort your pawns?',
        habitReframe: 'Keeping the king tucked away served you well earlier; once queens leave, switch gears and lead with the king.'
    }),
    'rook-in-front-of-passer': Object.freeze({
        id: 'rook-in-front-of-passer',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        label: 'Rook Trapped in Front of Passed Pawn',
        plainCoachHint: 'A rook sitting in front of a passed pawn loses squares as the pawn advances, whereas a rook behind it gains range every step.',
        socraticNudge: 'As that passed pawn moves forward, which side of it gives your rook more active squares?',
        habitReframe: 'Blocking from the front feels direct; swinging the rook behind the passed pawn keeps it active at long range.'
    }),
    'premature-tension-release': Object.freeze({
        id: 'premature-tension-release',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        label: 'Premature Tension Release',
        plainCoachHint: 'Resolving pawn tension too early often frees a cramped enemy piece or seals shut a file your rooks wanted.',
        socraticNudge: 'What changes if you keep the pawn tension one more move—does trading now help your pieces or theirs?',
        habitReframe: 'Clearing up central tension feels tidy; holding it while improving another piece often forces the opponent to blink first.'
    }),
    'accidental-stalemate': Object.freeze({
        id: 'accidental-stalemate',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Accidental Stalemate When Winning',
        plainCoachHint: 'Surrounding a lone enemy king without giving check can remove every legal move and turn a win into a draw.',
        socraticNudge: 'If you play that move without check, does their king still have at least one legal square left?',
        habitReframe: 'Squeezing the enemy king tightly works great—just add one quick legal-move check before any non-checking move.'
    }),
    'from-square-abandonment': Object.freeze({
        id: 'from-square-abandonment',
        eloBands: Object.freeze(['600-1000', '1000-1300']),
        label: 'Abandoning a Defensive Duty',
        plainCoachHint: 'Moving a piece forward can leave a teammate unguarded or uncover a line it was quietly blocking.',
        socraticNudge: 'Look back at the square your piece is leaving—what piece or line was it guarding there?',
        habitReframe: 'Spotting a strong landing square is half the check; add a half-second glance at the old square before committing.'
    }),
    'repeated-opening-piece': Object.freeze({
        id: 'repeated-opening-piece',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Moving the Same Piece Twice Early',
        plainCoachHint: 'Relocating one piece repeatedly in the opening leaves other pieces sleeping on the back rank.',
        socraticNudge: 'Which fresh piece on your back rank has not entered the game yet?',
        habitReframe: 'Trying to perfect one piece is understandable; getting a new piece into play first usually builds a stronger team.'
    }),
    'reflex-retreat-over-counterthreat': Object.freeze({
        id: 'reflex-retreat-over-counterthreat',
        eloBands: Object.freeze(['600-1000', '1000-1300']),
        label: 'Reflexive Retreat Ignoring Higher Danger Level',
        plainCoachHint: 'Running away automatically when a piece is attacked can miss a forcing check or a counter-attack on a more valuable target.',
        socraticNudge: 'Before saving that attacked piece, do you have a forcing check or a threat against something even bigger?',
        habitReframe: 'Wanting to rescue an attacked piece is natural; scan Danger Levels first to see whether a bigger counter-threat takes priority.'
    }),
    'snap-recapture': Object.freeze({
        id: 'snap-recapture',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        label: 'Autopilot Recapture Missing In-Between Move',
        plainCoachHint: 'Taking back automatically on the spot can overlook a forcing in-between check or stronger counter-threat.',
        socraticNudge: 'Before recapturing right away, is there a forcing check or queen threat you can slip in first?',
        habitReframe: 'Recapturing feels automatic; pausing one beat to scan forcing in-between moves often uncovers an extra gain.'
    }),
    'wrong-capture-order': Object.freeze({
        id: 'wrong-capture-order',
        eloBands: Object.freeze(['0-600', '600-1000']),
        label: 'Leading a Trade With Too Expensive a Piece',
        plainCoachHint: 'Starting a pileup capture with a higher-value piece instead of the cheapest attacker lets the opponent stop ahead.',
        socraticNudge: 'If you send your cheapest attacker in first, how does the count look after each capture?',
        habitReframe: 'Spotting the target is great—just send the cheapest helper in first and verify the count after every step.'
    }),
    'prophylaxis-blindness': Object.freeze({
        id: 'prophylaxis-blindness',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        label: 'Ignoring Opponent\'s Strategic Counterplay',
        plainCoachHint: 'Pushing your own plan without checking what liberating pawn break or outpost they want hands them easy counterplay.',
        socraticNudge: 'Pause: if it were their turn again, what pawn break or square would they try first?',
        habitReframe: 'Driving your own plan is strong; pairing it with a quick pause to check what they would play next keeps control in your hands.'
    })
});

const MISCONCEPTION_ALIASES = Object.freeze({
    'hanging-piece': 'loose-pieces',
    'hanging': 'loose-pieces',
    'undefended': 'loose-pieces',
    'missed-check': 'missed-checks',
    'premature-queen': 'early-queen',
    'king-safety': 'king-shield-weakening',
    'king-shield': 'king-shield-weakening',
    'ignored-opponent-threat': 'ignored-opponent-intent',
    'missed-threat': 'ignored-opponent-intent',
    'street-crossing': 'ignored-opponent-intent',
    'unfavorable-trade': 'bad-trade',
    'flank-push': 'premature-flank-push',
    'aimless-shuffling': 'passive-drift',
    'drifting': 'passive-drift',
    'passive-king-endgame': 'endgame-passive-king',
    'passive-king': 'endgame-passive-king',
    'rook-front-passer': 'rook-in-front-of-passer',
    'tension-release': 'premature-tension-release',
    'stalemate': 'accidental-stalemate',
    'abandoned-guard': 'from-square-abandonment',
    'same-piece-twice': 'repeated-opening-piece',
    'danger-levels': 'reflex-retreat-over-counterthreat',
    'reflex-retreat': 'reflex-retreat-over-counterthreat',
    'zwischenzug': 'snap-recapture',
    'in-between-move': 'snap-recapture',
    'capture-order': 'wrong-capture-order',
    'prophylaxis': 'prophylaxis-blindness',
    'missed-prophylaxis': 'prophylaxis-blindness'
});

export function getMisconception(idOrMotif) {
    if(!idOrMotif || typeof idOrMotif !== 'string') return null;
    const key = idOrMotif.trim().toLowerCase().replace(/[\s_]+/g, '-');
    return MISCONCEPTION_TAXONOMY[key]
        || MISCONCEPTION_TAXONOMY[MISCONCEPTION_ALIASES[key]]
        || null;
}

export const COACHING_HABIT_RULES = Object.freeze({
    maxQuestionsPerTurn: 1,
    antiAdviceMonster: Object.freeze({
        hintBeforeAnswer: 'Invite the player\'s read or offer one narrow clue before revealing an engine move unless they asked a direct factual lookup.',
        respectTopicLock: 'Stay anchored to the exact square, move, or worry the player raised instead of pivoting to an unrelated eval swing.',
        deflectDirectAskOnce: 'When asked "what should I play?" in coaching flow, invite their first instinct once before sharing a concrete option.',
        banDisguisedAdviceQuestions: 'Never disguise a move suggestion as a leading question like "Have you thought about Nf5?"—ask openly or offer an option transparently.',
        rewriteWhyToWhat: 'Avoid defensive "Why did you play that?" framing; use curious "What were you aiming for?" phrasing.',
        honorFactualLookup: 'Answer direct factual questions (legality, mate count, explicit "just show me") straight away without Socratic friction.',
        neutralThirdObject: 'Evaluate the board move neutrally rather than judging the player, preserving dignity and autonomy.',
        maxCoachOptions: 2
    }),
    zeroRunwayRules: Object.freeze({
        stripPreamble: 'Jump straight into the board point or question with zero throat-clearing or meta-framing.',
        maxSentencesAutomatic: 2,
        maxSentencesChat: 3,
        targetWordsRange: Object.freeze([14, 34]),
        holdThinkingSilence: 'After a prompt or light hint, stay quiet during pauses instead of repeating or piling on clues.',
        microAcknowledgeFirst: 'Acknowledge the player\'s actual read in a few natural words before shifting focus.',
        peakEndOneTakeaway: 'Close reviews with one crisp takeaway or retrieval question, never a multi-bullet dump.'
    }),
    socraticNudges: Object.freeze({
        focus: Object.freeze([
            'Which piece or target on the board needs attention first?',
            'If you solve just one problem here, which one comes first?',
            'What is the main pressure point for you in this spot?'
        ]),
        expand: Object.freeze([
            'Good start—what else catches your eye here?',
            'What is one other candidate move worth comparing with that?',
            'Anything else on the board, or should we weigh those two?'
        ]),
        tradeoff: Object.freeze([
            'If you commit to that move, what square or option are you giving up?',
            'You see the upside—what is the main concession it leaves behind?',
            'Who gets the cleaner pieces once that swap finishes?'
        ]),
        opponent_intent: Object.freeze([
            'What is their last move aiming at if you leave it alone?',
            'Assume they spot your idea—what is their most annoying reply?',
            'What square or break are they setting up next turn?'
        ]),
        plan: Object.freeze([
            'What kind of position are you trying to reach over the next few moves?',
            'Which of your pieces is doing the least right now, and where does it want to go?',
            'Which side of the board do your pawns and pieces actually point toward?'
        ]),
        reframe_why: Object.freeze([
            'What were you hoping that move would set up?',
            'What caught your eye about playing that square?'
        ]),
        closure: Object.freeze([
            'What is the one habit from this game you want to carry into the next one?'
        ])
    })
});

export const INNER_GAME_RULES = Object.freeze({
    nonJudgmentalObservation: Object.freeze({
        rule: 'State concrete board geometry neutrally without labeling the move or player as terrible, stupid, or habitual.',
        avoidLabels: Object.freeze(['terrible', 'awful', 'horrible', 'stupid', 'you always', 'you never', 'bad blunder'])
    }),
    overloadCap: Object.freeze({
        maxAnchorIdeas: 1,
        rule: 'Deliver at most one concrete anchor idea per message so conscious Self-1 overthinking does not jam intuitive Self-2 pattern recognition.'
    }),
    flowProtection: Object.freeze({
        preferSilenceOnFlowStreak: true,
        minAccurateStreakForFlow: 4,
        avoidPraiseInterruption: true,
        speakOnlyForHiddenTurningPoint: true,
        rule: 'During an accurate flow streak, stay silent on routine good moves; even praise can pull the player into self-conscious evaluation.'
    }),
    hereAndNowReset: Object.freeze({
        rule: 'When a player blunders or tilts, drop the past move immediately and anchor attention on one simple present-moment board task.'
    }),
    replaceNotFightHabits: Object.freeze({
        rule: 'Acknowledge what an old habit was trying to achieve and offer one simpler replacement check instead of fighting it with scolding.'
    }),
    visualOverVerbal: Object.freeze({
        rule: 'Favor concrete visual landmarks (squares, open diagonals, loose pieces) over abstract multi-clause rules.'
    })
});

const EMOTIONAL_CALIBRATION = Object.freeze({
    shocking_blunder: Object.freeze({
        wordMultiplier: 0.9,
        maxCap: 28,
        toneNote: 'Calm, warm, genuinely supportive reset (never blunt or lecturing); acknowledge the sting briefly and anchor on the simplest practical way to keep fighting.'
    }),
    tilt_spiral: Object.freeze({
        wordMultiplier: 0.5,
        maxCap: 16,
        toneNote: 'Quiet de-escalation: halve verbosity, skip past errors and criticism, offer one simple here-and-now check.'
    }),
    cognitive_overload: Object.freeze({
        wordMultiplier: 0.65,
        maxCap: 20,
        toneNote: 'Strip to one plain visual anchor with zero jargon and calm reassurance.'
    }),
    in_the_zone_flow: Object.freeze({
        wordMultiplier: 0.55,
        maxCap: 16,
        toneNote: 'Protect flow by staying silent on routine moves; speak briefly only for a hidden turning point.'
    }),
    clutch_comeback: Object.freeze({
        wordMultiplier: 0.85,
        maxCap: 24,
        toneNote: 'Brief, understated genuine respect for the resource—no over-the-top hype.'
    }),
    time_trouble: Object.freeze({
        wordMultiplier: 0.5,
        maxCap: 18,
        toneNote: 'Ultra-crisp time-trouble pointer: one immediate practical target, zero questions or fluff.'
    }),
    excited_breakthrough: Object.freeze({
        wordMultiplier: 0.85,
        maxCap: 28,
        toneNote: 'Warm, genuine celebration of the tactical breakthrough in plain English, zero quizzing.'
    }),
    wants_clarity: Object.freeze({
        wordMultiplier: 0.95,
        maxCap: 32,
        toneNote: 'Direct, concrete, zero-defensiveness explanation of the exact board cause.'
    }),
    steady_focus: Object.freeze({
        wordMultiplier: 1,
        maxCap: 36,
        toneNote: 'Warm, natural club-coach tone; one clear chess idea in plain English, light dry candor okay on minor slips.'
    })
});

const PHASE_PRINCIPLES = Object.freeze({
    opening: Object.freeze({
        '0-600': 'Bring out knights and bishops toward the center and tuck your king safely behind intact pawns before attacking.',
        '600-1000': 'Develop minor pieces with purpose, contest the center, castle early, and avoid moving one piece repeatedly.',
        '1000-1300': 'Connect your opening setup to the pawn breaks and target squares you want in the middlegame.',
        '1300-1600': 'Shape a clear imbalance early and match urgency to whether you lead or trail in development.'
    }),
    middlegame: Object.freeze({
        '0-600': 'Keep every piece guarded, scan what their last move hits, and coordinate teammates onto one target.',
        '600-1000': 'Check forcing checks, captures, and threats for both sides, and improve whichever piece has the least room.',
        '1000-1300': 'Pick the sector your pawns point toward, read their intent first, and verify opponent checks at the end of lines.',
        '1300-1600': 'Match tempo to your imbalance—press quickly with dynamic leads, or kill counterplay first with static advantages.'
    }),
    endgame: Object.freeze({
        '0-600': 'Bring your king into the fight, push passed pawns safely, and double-check against stalemate before non-checks.',
        '600-1000': 'Activate your king toward the center right away, lead ahead of your pawn, and swap pieces when ahead.',
        '1000-1300': 'Fight for opposition, keep rooks behind passed pawns, and simplify cleanly when extra material decides.',
        '1300-1600': 'Keep rooks active behind passers, apply Philidor/Lucena technique, and neutralize counterplay before pushing.'
    })
});

export function pickSocraticNudge(intent = 'focus', variantIndex = 0) {
    const key = typeof intent === 'string' ? intent.trim().toLowerCase() : 'focus';
    const bank = COACHING_HABIT_RULES.socraticNudges[key] || COACHING_HABIT_RULES.socraticNudges.focus;
    const idx = Number.isInteger(variantIndex) && variantIndex >= 0 ? variantIndex % bank.length : 0;
    return bank[idx];
}

export function isJargonBlocked(term, eloBand = DEFAULT_ELO_BAND) {
    if(!term || typeof term !== 'string') return false;
    const band = normalizeEloBand(eloBand);
    const needle = term.trim().toLowerCase();
    return ELO_CURRICULUM[band].avoidJargon.some(blocked =>
        needle === blocked || needle.includes(blocked) || blocked.includes(needle));
}

export function selectPedagogyAngle({
    eloBand = DEFAULT_ELO_BAND,
    motif = null,
    misconception = null,
    phase = 'middlegame',
    emotionalState = 'steady_focus',
    intent = null
} = {}) {
    const band = normalizeEloBand(eloBand);
    const curriculum = ELO_CURRICULUM[band];
    const matchedMisconception = getMisconception(misconception) || getMisconception(motif);
    const normalizedPhase = PHASE_PRINCIPLES[phase] ? phase : 'middlegame';
    const emotionKey = EMOTIONAL_CALIBRATION[emotionalState] ? emotionalState : 'steady_focus';
    const calibration = EMOTIONAL_CALIBRATION[emotionKey];

    const rawPrinciple = matchedMisconception
        ? matchedMisconception.plainCoachHint
        : PHASE_PRINCIPLES[normalizedPhase][band] || curriculum.coachingFocus;
    const principle = calibrateEloRegisterText(rawPrinciple, band);

    let socraticNudge;
    if(emotionKey === 'tilt_spiral' || emotionKey === 'shocking_blunder') {
        socraticNudge = 'What is the one calm square or defender that stabilizes things right now?';
    } else if(emotionKey === 'cognitive_overload') {
        socraticNudge = 'Just looking at their last move, which single piece of yours needs attention first?';
    } else if(intent && COACHING_HABIT_RULES.socraticNudges[intent]) {
        socraticNudge = pickSocraticNudge(intent);
    } else if(matchedMisconception) {
        socraticNudge = matchedMisconception.socraticNudge;
    } else {
        const defaultIntent = normalizedPhase === 'opening' ? 'plan'
            : normalizedPhase === 'endgame' ? 'focus' : 'opponent_intent';
        socraticNudge = pickSocraticNudge(defaultIntent);
    }

    const maxWords = Math.max(12, Math.min(calibration.maxCap, Math.round(curriculum.maxWords * calibration.wordMultiplier)));

    return Object.freeze({
        eloBand: band,
        principle,
        socraticNudge,
        avoidJargon: curriculum.avoidJargon,
        maxWords,
        toneNote: calibration.toneNote
    });
}

// ---------------------------------------------------------------------------
// Knowledge Layer: Beginner Analogies & Plain-English Scaffolding
// ---------------------------------------------------------------------------

export const BEGINNER_ANALOGIES = Object.freeze({
    check_escape_filter: Object.freeze({
        id: 'check_escape_filter',
        name: 'Capture / Block / Run Check Filter',
        eloBands: Object.freeze(['0-600', '600-1000']),
        steps: Object.freeze(['Capture the attacker', 'Block the attacking line', 'Run the king to a safe square']),
        knightReminder: 'A knight jumps right over blockers, so against a knight check only capturing the knight or moving the king works.',
        doubleCheckReminder: 'Against a double check from two attackers at once, only moving the king is legal.',
        plainExplanation: 'Escape check by testing three doors in order: knock out the checker, put a shield in the path, or step the king out of danger—remembering knights leap over shields.',
        habit: 'When in check, test Capture, Block, or Run in order—and remember a knight check leaps over blockers, so only capturing it or moving your king works.'
    }),
    street_crossing_check: Object.freeze({
        id: 'street_crossing_check',
        name: 'Street-Crossing Look-Both-Ways Check',
        eloBands: Object.freeze(['0-600', '600-1000']),
        plainExplanation: 'Your opponent plays half the moves, so pause like crossing a street and look at what their last move just attacked or uncovered before touching your own piece.',
        habit: 'Look both ways like crossing a street before every move: see what their last move attacks and confirm your target square is safe.'
    }),
    ciepc_defense_menu: Object.freeze({
        id: 'ciepc_defense_menu',
        name: 'CIEPC Attack-Defense Menu',
        eloBands: Object.freeze(['0-600', '600-1000']),
        steps: Object.freeze([
            'Capture the attacker',
            'Interpose a blocker',
            'Evade to a safe square',
            'Protect with a teammate',
            'Counterattack something bigger'
        ]),
        plainExplanation: 'When a piece comes under attack, retreating is only one of five tools—compare Capture, Interpose, Evade, Protect, and Counterattack before choosing.',
        habit: 'When a piece is attacked, check all five rescues—Capture, Interpose, Evade, Protect, or Counterattack—instead of rushing to retreat.'
    }),
    danger_levels: Object.freeze({
        id: 'danger_levels',
        name: 'Danger Levels Counter-Threat Hierarchy',
        eloBands: Object.freeze(['600-1000', '1000-1300']),
        hierarchy: Object.freeze(['king/checkmate', 'queen', 'rook', 'minor piece', 'pawn']),
        plainExplanation: 'You do not have to rescue an attacked piece if you can threaten an equal or higher-value target first—a check or queen threat outranks saving a minor piece.',
        habit: 'Before automatically running with an attacked piece, check Danger Levels—a forcing check or attack on something more valuable takes priority.'
    }),
    anti_hope_chess_count_defenders: Object.freeze({
        id: 'anti_hope_chess_count_defenders',
        name: 'Anti-Hope-Chess & Defender Counting',
        eloBands: Object.freeze(['0-600', '600-1000']),
        plainExplanation: 'Never play a move hoping your opponent misses a capture—count attackers against defenders cheapest-first, and verify you stay even or ahead if they stop trading early.',
        habit: 'Skip hope chess: count attackers against defenders cheapest-first, and assume your opponent spots every reply and stops trading whenever ahead.'
    }),
    team_sport_opening: Object.freeze({
        id: 'team_sport_opening',
        name: 'Whole-Team Opening Scaffolding',
        eloBands: Object.freeze(['0-600', '600-1000']),
        plainExplanation: 'One superstar queen cannot beat a full team alone—put pawns in the middle, bring out every knight and bishop once, and castle into safety.',
        habit: 'Put a pawn in the center, bring out every knight and bishop once before moving the queen, and tuck your king safely away by castling.'
    }),
    stalemate_safe_box: Object.freeze({
        id: 'stalemate_safe_box',
        name: 'Shrinking Box & Stalemate Safety Check',
        eloBands: Object.freeze(['0-600', '600-1000']),
        plainExplanation: 'Fence a lone king toward the edge without random checks, and before any non-check move make sure the enemy king still has a legal square to avoid stalemate.',
        habit: 'Before any non-check move against a lone king, confirm they still have a legal square so you never turn a win into stalemate.'
    }),
    on_the_ice_counting: Object.freeze({
        id: 'on_the_ice_counting',
        name: 'Count Active Pieces on the Board',
        eloBands: Object.freeze(['0-600', '600-1000']),
        plainExplanation: 'Judge material by pairing matching pieces still active on the board rather than staring at the pile of captured pieces off to the side.',
        habit: 'Count the active pieces still on the board by pairing matching types rather than guessing from captured pieces off to the side.'
    })
});

const BEGINNER_ANALOGY_ALIASES = Object.freeze({
    'check-escape': 'check_escape_filter',
    'check_escape': 'check_escape_filter',
    'capture-block-run': 'check_escape_filter',
    'knight-check': 'check_escape_filter',
    'street-crossing': 'street_crossing_check',
    'look-both-ways': 'street_crossing_check',
    'ciepc': 'ciepc_defense_menu',
    'attack-defense': 'ciepc_defense_menu',
    'danger-levels': 'danger_levels',
    'counter-threat': 'danger_levels',
    'hope-chess': 'anti_hope_chess_count_defenders',
    'count-defenders': 'anti_hope_chess_count_defenders',
    'counting-defenders': 'anti_hope_chess_count_defenders',
    'team-opening': 'team_sport_opening',
    'early-queen': 'team_sport_opening',
    'stalemate': 'stalemate_safe_box',
    'shrinking-box': 'stalemate_safe_box',
    'material-count': 'on_the_ice_counting'
});

export function getBeginnerAnalogy(idOrAlias) {
    if(!idOrAlias || typeof idOrAlias !== 'string') return null;
    const raw = idOrAlias.trim().toLowerCase();
    const underscore = raw.replace(/[\s-]+/g, '_');
    const hyphen = raw.replace(/[\s_]+/g, '-');
    return BEGINNER_ANALOGIES[underscore]
        || BEGINNER_ANALOGIES[BEGINNER_ANALOGY_ALIASES[hyphen]]
        || BEGINNER_ANALOGIES[BEGINNER_ANALOGY_ALIASES[underscore]]
        || null;
}

export const PLAIN_ENGLISH_VOCABULARY = Object.freeze({
    '0-600': Object.freeze({
        eloBand: '0-600',
        maxCoordinatesPerTurn: 1,
        scaffoldingStyle: 'One concrete visual landmark at a time using everyday spatial language before square names.',
        preferredTerms: Object.freeze([
            'unguarded piece',
            'bodyguard',
            'two-for-one attack',
            'safe house (castling)',
            'check escape (capture, block, or run)',
            'open lane',
            'lone king box'
        ]),
        termTranslations: Object.freeze({
            hanging_piece: 'unguarded piece sitting out for free',
            fork: 'two-for-one move attacking two pieces at once',
            pin: 'piece stuck acting as bodyguard in front of a bigger piece',
            skewer: 'attacking a big piece in front so it moves and exposes the piece behind',
            castling: 'tucking your king into a safe house while waking up the corner rook',
            luft: 'tiny escape window for your castled king',
            prophylaxis: 'looking both ways at what they want to grab next',
            imbalances: 'which side has more active helpers on the board',
            zwischenzug: 'forcing check before taking back'
        })
    }),
    '600-1000': Object.freeze({
        eloBand: '600-1000',
        maxCoordinatesPerTurn: 2,
        scaffoldingStyle: 'Short practical tactical cues combining plain English with foundational terms (CCA, Danger Levels, pins, forks, counting defenders).',
        preferredTerms: Object.freeze([
            'Checks, Captures, and Attacks (CCA)',
            'Danger Levels',
            'counting attackers vs defenders',
            'keep the tension',
            'open file highway',
            'active king',
            'escape window (luft)'
        ]),
        termTranslations: Object.freeze({
            prophylaxis: 'stopping their main threat before pushing your own plan',
            zwischenzug: 'in-between check or queen threat before recapturing',
            outpost: 'protected forward square their pawns cannot chase away',
            imbalances: 'concrete differences like extra space, safer king, or better minor pieces',
            opposition: 'kings standing face-to-face to fight for key squares'
        })
    })
});

// ---------------------------------------------------------------------------
// Knowledge Layer: Positional Imbalances & Practical Trade Rules
// ---------------------------------------------------------------------------

export const IMBALANCE_GUIDANCE = Object.freeze({
    superior_minor_piece: Object.freeze({
        id: 'superior_minor_piece',
        name: 'Superior Minor Piece',
        category: 'static_or_dynamic',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Judge knights and bishops by terrain and active jobs rather than equal 3-point arithmetic—open two-wing boards favor bishops and the bishop pair, while closed boards and 5th/6th-rank outposts empower knights.',
        coachHabit: 'Compare minor pieces by terrain rather than points—steer open two-wing boards for bishops and anchor knights on protected advanced outposts.',
        actionRules: Object.freeze([
            'Keep lines fluid when you hold the bishop pair; trade off one enemy bishop to neutralize theirs.',
            'Repair a hemmed-in bishop by shifting blocking pawns, slipping it outside the pawn chain, or swapping it for a healthy enemy minor piece.',
            'Reroute a passive knight patiently toward a 5th- or 6th-rank outpost instead of leaving it idle.'
        ]),
        fantasySetupCue: 'Picture your knight anchored on an unchallengeable forward outpost or your bishops slicing uncluttered diagonals across both wings.'
    }),
    pawn_structure: Object.freeze({
        id: 'pawn_structure',
        name: 'Pawn Structure',
        category: 'static',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Pawns never move backward and permanently shape open files, weak squares, and endgames—use isolated pawns for active piece play when you own them, and blockade plus simplify against them when you oppose them.',
        coachHabit: 'Treat every pawn move as permanent—with an isolated pawn attack actively with pieces, and against one blockade in front and trade minor pieces.',
        actionRules: Object.freeze([
            'With an isolated queen pawn, keep minor pieces on to build dynamic pressure and only push it forward as a concrete strike.',
            'Against an isolated or backward pawn, blockade the square in front, trade minor pieces, and target a second weakness on the other wing.',
            'Evaluate doubled pawns concretely: accept them when they open rook files or control key central squares, target them when isolated and immobile.'
        ]),
        fantasySetupCue: 'Picture a firm blockade right in front of their weak pawn while your pieces probe a second target on the opposite flank.'
    }),
    space: Object.freeze({
        id: 'space',
        name: 'Space',
        category: 'static',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Extra territory behind advanced pawn chains boosts your mobility and cramps enemy pieces, though every forward pawn push leaves squares behind it that must be watched.',
        coachHabit: 'When ahead in space keep pieces on so the opponent stays cramped; when cramped, trade pieces and strike back with pawn breaks.',
        actionRules: Object.freeze([
            'Avoid unnecessary piece swaps when you hold more territory.',
            'Fight an enemy space edge through piece exchanges, timely pawn breaks, or infiltrating the holes left behind their advanced pawns.',
            'In locked centers, expand on the flank where your pawn chain points without sealing the files your own rooks need.'
        ]),
        fantasySetupCue: 'Picture your pieces shifting smoothly from wing to wing behind your space wedge while enemy pieces step on each other.'
    }),
    material: Object.freeze({
        id: 'material',
        name: 'Material',
        category: 'static',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Extra material wins endgames when consolidated, yet must always be weighed against dynamic compensation like open lines, development leads, or king exposure.',
        coachHabit: 'Check what dynamic compensation a material grab concedes before taking, and consolidate cleanly right after winning material.',
        actionRules: Object.freeze([
            'When up the exchange, open files so your rooks infiltrate; when down it, close files and plant your minor piece on a rock-solid outpost.',
            'Pause to regroup and neutralize counterplay right after winning material instead of getting greedy.',
            'Accept positional sacrifices only when the board grants lasting compensation such as an uncontested outpost or fierce king attack.'
        ]),
        fantasySetupCue: 'Picture your extra rook invading open files—or your minor piece anchoring a fortress—after consolidating the board.'
    }),
    key_files_and_squares: Object.freeze({
        id: 'key_files_and_squares',
        name: 'Key Files, Squares & Outposts',
        category: 'static',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Open files activate rooks toward the 7th rank, while permanent weak squares (holes) hand knights and bishops commanding forward posts.',
        coachHabit: 'Contest open files for your rooks early, and trade off enemy defenders of a key outpost before landing your piece there.',
        actionRules: Object.freeze([
            'Use pawn breaks to pry open files for inactive rooks and fight for 7th-rank entry squares.',
            'Eliminate the enemy minor piece guarding a critical hole before occupying that outpost.',
            'Target weakened color complexes around the enemy king with a matching bishop and queen.'
        ]),
        fantasySetupCue: 'Picture your rook doubled on the open file or invading the 7th rank while a knight owns a central hole.'
    }),
    development: Object.freeze({
        id: 'development',
        name: 'Lead in Development',
        category: 'dynamic',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'A development lead is temporary energy that evaporates if you play slowly; convert it quickly by opening central lines or stopping enemy castling.',
        coachHabit: 'Treat a lead in development as a burning fuse—open central lines urgently before they castle, and keep lines closed when behind.',
        actionRules: Object.freeze([
            'When ahead in development against an uncastled king, open central files immediately even at the cost of a pawn.',
            'When behind in development, avoid opening the center, skip flank pawn-grabbing, and rush to castle.',
            'Cash in a temporary development edge for a lasting structural or material gain before the opponent catches up.'
        ]),
        fantasySetupCue: 'Picture every mobilized piece aiming down newly opened central files before the enemy king can castle.'
    }),
    initiative: Object.freeze({
        id: 'initiative',
        name: 'Initiative',
        category: 'dynamic',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Initiative lets you dictate the pace so the opponent must answer your threats; preserve it by verifying enemy threats concretely instead of playing obediently.',
        coachHabit: 'Keep pressing your own active agenda—verify concretely whether an enemy threat actually works before surrendering tempo to defend it.',
        actionRules: Object.freeze([
            'Test apparent opponent threats with healthy skepticism instead of automatically retreating.',
            'Distinguish toothless one-move scares from real strategic plans that deserve early interruption.',
            'Avoid lazy waiting moves; require every turn to improve a piece, tighten pressure, or advance your plan.'
        ]),
        fantasySetupCue: 'Picture forcing the opponent into reactive defense on every turn while each of your moves upgrades a piece.'
    }),
    king_safety: Object.freeze({
        id: 'king_safety',
        name: 'King Safety',
        category: 'static_or_dynamic',
        fourthEditionAddition: true,
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'A stranded central king or stripped pawn shield overrides quieter positional factors—punish exposed kings immediately and protect your own before wing play.',
        coachHabit: 'Treat an uncastled or stripped enemy king as priority one by opening central lines, while securing your own king shelter before attacking.',
        actionRules: Object.freeze([
            'Prevent an uncastled enemy king from escaping to safety and rip open central files toward it.',
            'Check your own king shelter and back-rank vulnerabilities before grabbing wing pawns or launching flank attacks.'
        ]),
        fantasySetupCue: 'Picture your king calmly sheltered behind intact pawns while your pieces swarm open lines against their exposed monarch.'
    }),
    statics_vs_dynamics: Object.freeze({
        id: 'statics_vs_dynamics',
        name: 'Statics vs. Dynamics',
        category: 'meta_imbalance',
        fourthEditionAddition: true,
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        summary: 'Permanent static edges (structure, space, good minor piece, material) grow stronger over time, whereas dynamic edges (development, initiative, attack) fade fast unless pressed urgently.',
        coachHabit: 'Match tempo to your imbalance—strike quickly or convert temporary dynamic energy, and extinguish counterplay patiently when holding permanent static edges.',
        actionRules: Object.freeze([
            'Ask whether the position calls for urgent dynamic action or patient static accumulation.',
            'Convert temporary piece activity into a durable structural or material gain before the initiative cools.',
            'When ahead statically, neutralize enemy dynamic counterplay first before harvesting long-term weaknesses.'
        ]),
        fantasySetupCue: 'Picture either cashing in your urgent dynamic burst right now or calmly stripping away their last counterplay to win a clean endgame.'
    })
});

const IMBALANCE_ALIASES = Object.freeze({
    'minor-piece': 'superior_minor_piece',
    'minor-pieces': 'superior_minor_piece',
    'bishop-pair': 'superior_minor_piece',
    'bad-bishop': 'superior_minor_piece',
    'knight-vs-bishop': 'superior_minor_piece',
    'pawn-structure': 'pawn_structure',
    'iqp': 'pawn_structure',
    'isolated-pawn': 'pawn_structure',
    'backward-pawn': 'pawn_structure',
    'doubled-pawns': 'pawn_structure',
    'two-weaknesses': 'pawn_structure',
    'space-advantage': 'space',
    'cramped': 'space',
    'exchange': 'material',
    'outpost': 'key_files_and_squares',
    'outposts': 'key_files_and_squares',
    'open-file': 'key_files_and_squares',
    'holes': 'key_files_and_squares',
    'seventh-rank': 'key_files_and_squares',
    'lead-in-development': 'development',
    'tempo': 'initiative',
    'king-safety': 'king_safety',
    'uncastled-king': 'king_safety',
    'statics': 'statics_vs_dynamics',
    'dynamics': 'statics_vs_dynamics',
    'static-vs-dynamic': 'statics_vs_dynamics'
});

export function getImbalanceGuidance(idOrAlias) {
    if(!idOrAlias || typeof idOrAlias !== 'string') return null;
    const raw = idOrAlias.trim().toLowerCase();
    const underscore = raw.replace(/[\s-]+/g, '_');
    const hyphen = raw.replace(/[\s_]+/g, '-');
    return IMBALANCE_GUIDANCE[underscore]
        || IMBALANCE_GUIDANCE[IMBALANCE_ALIASES[hyphen]]
        || IMBALANCE_GUIDANCE[IMBALANCE_ALIASES[underscore]]
        || null;
}

export const TRADE_RULES = Object.freeze({
    trade_worst_for_best: Object.freeze({
        id: 'trade_worst_for_best',
        name: 'Trade Your Worst Piece for Their Best',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'superior_minor_piece',
        rule: 'Exchange a hemmed-in or passive piece for an active enemy piece guarding key weaknesses or pressing your camp.',
        coachHabit: 'Seek trades that swap your least active piece for their most active defender or attacker.'
    }),
    space_advantage_keep_pieces: Object.freeze({
        id: 'space_advantage_keep_pieces',
        name: 'Avoid Trades When Up Space',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'space',
        rule: 'When holding extra space, keep pieces on the board so the opponent remains cramped; when cramped yourself, seek trades to create breathing room.',
        coachHabit: 'Avoid unnecessary piece trades when ahead in space so your opponent stays cramped, and seek trades when you are the cramped side.'
    }),
    against_iqp_trade_minors_keep_heavies: Object.freeze({
        id: 'against_iqp_trade_minors_keep_heavies',
        name: 'Against an IQP: Trade Minors, Keep Heavy Pieces',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'pawn_structure',
        rule: 'Against an isolated queen pawn, trade off minor pieces to drain their dynamic attacking potential while keeping heavy pieces (queen and rook) so the isolated pawn remains permanently exposed in the endgame and their king cannot safely walk out to defend it.',
        coachHabit: 'Against an isolated queen pawn, blockade in front and trade minor pieces to drain their dynamic attacking potential while keeping heavy pieces on so the pawn stays exposed in the endgame.'
    }),
    opposite_colored_bishops: Object.freeze({
        id: 'opposite_colored_bishops',
        name: 'Opposite-Colored Bishops: Middlegame Attack vs. Endgame Draw',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'superior_minor_piece',
        rule: 'Opposite-colored bishops supercharge middlegame attacks (the defending bishop cannot contest the attacked color complex) but heavily favor the defender in pure endgames.',
        coachHabit: 'Use opposite-colored bishops to sharpen middlegame attacks, but avoid trading down into a pure opposite-colored bishop endgame when trying to convert an extra pawn.'
    }),
    neutralize_bishop_pair: Object.freeze({
        id: 'neutralize_bishop_pair',
        name: 'Neutralize the Bishop Pair',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'superior_minor_piece',
        rule: 'Against two bishops, trade off one of their bishops to remove their two-color coverage.',
        coachHabit: 'Against an enemy bishop pair, look to trade off one of their bishops so they lose effortless control of both square colors.'
    }),
    trade_outpost_defender: Object.freeze({
        id: 'trade_outpost_defender',
        name: 'Trade Off the Outpost Defender',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'key_files_and_squares',
        rule: 'Before landing a knight or piece on a weak square, swap off the enemy piece defending that square.',
        coachHabit: 'Before occupying a key outpost, trade off the enemy piece guarding that square so your landing post goes unchallenged.'
    }),
    verbal_trade_justification: Object.freeze({
        id: 'verbal_trade_justification',
        name: 'Name a Concrete Gain or Keep the Tension',
        eloBands: Object.freeze(['600-1000', '1000-1300', '1300-1600']),
        imbalance: 'initiative',
        rule: 'Never trade equal pieces on autopilot; require one clear positional or tactical gain left on the board, otherwise keep the tension.',
        coachHabit: 'Keep the tension instead of trading on sight unless you can name one concrete improvement the swap leaves on your board.'
    }),
    two_minors_over_rook_and_pawn: Object.freeze({
        id: 'two_minors_over_rook_and_pawn',
        name: 'Two Active Minor Pieces Beat Rook and Pawn Early',
        eloBands: Object.freeze(['600-1000', '1000-1300']),
        imbalance: 'material',
        rule: 'In the opening and early middlegame, two developed minor pieces usually dominate a corner rook and pawn despite matching 6-for-6 points.',
        coachHabit: 'Keep two active minor pieces in the opening and middlegame instead of swapping them for an unactivated rook and pawn.'
    }),
    trade_blockading_minors_for_passer: Object.freeze({
        id: 'trade_blockading_minors_for_passer',
        name: 'Trade Minor Blockaders to Unleash a Passed Pawn',
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        imbalance: 'pawn_structure',
        rule: 'Trade off enemy knights and bishops that cheaply blockade your passed pawn, forcing heavy pieces into awkward defensive duty.',
        coachHabit: 'When pushing a passed pawn, trade off enemy minor pieces that blockade it cheaply so their heavy pieces get stuck defending.'
    })
});

const TRADE_RULE_ALIASES = Object.freeze({
    'worst-for-best': 'trade_worst_for_best',
    'bad-bishop-trade': 'trade_worst_for_best',
    'space-trade': 'space_advantage_keep_pieces',
    'up-space': 'space_advantage_keep_pieces',
    'avoid-trades-up-space': 'space_advantage_keep_pieces',
    'iqp-trade': 'against_iqp_trade_minors_keep_heavies',
    'against-iqp': 'against_iqp_trade_minors_keep_heavies',
    'iqp': 'against_iqp_trade_minors_keep_heavies',
    'ocb': 'opposite_colored_bishops',
    'opposite-colored-bishops': 'opposite_colored_bishops',
    'bishop-pair-trade': 'neutralize_bishop_pair',
    'outpost-defender': 'trade_outpost_defender',
    'keep-tension': 'verbal_trade_justification',
    'tension': 'verbal_trade_justification',
    'two-minors-vs-rook': 'two_minors_over_rook_and_pawn',
    'passer-blockade': 'trade_blockading_minors_for_passer'
});

export function getTradeRule(idOrAlias) {
    if(!idOrAlias || typeof idOrAlias !== 'string') return null;
    const raw = idOrAlias.trim().toLowerCase();
    const underscore = raw.replace(/[\s-]+/g, '_');
    const hyphen = raw.replace(/[\s_]+/g, '-');
    return TRADE_RULES[underscore]
        || TRADE_RULES[TRADE_RULE_ALIASES[hyphen]]
        || TRADE_RULES[TRADE_RULE_ALIASES[underscore]]
        || null;
}

// ---------------------------------------------------------------------------
// Knowledge Layer: Prophylaxis & Real-Time Practical Habits (1100-1600+)
// ---------------------------------------------------------------------------

export const PROPHYLAXIS_AND_REALTIME_HABITS = Object.freeze({
    prophylaxis: Object.freeze({
        minElo: 1100,
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        coachingRule: 'Pause: if it were their turn again, what would they try?',
        habit: 'Before launching your own plan, pause and ask what your opponent wants if it were their turn again.',
        distinctionFromParanoia: 'Verify concretely that their threatened idea actually works before spending a tempo stopping it—block real breaks and outposts, not phantom scares.',
        patterns: Object.freeze([
            'Freeze the single liberating pawn break that would free their cramped army.',
            'Deny enemy knights advanced 4th- or 5th-rank outposts with subtle pawn or piece control.',
            'Retreat threatened pieces to squares that refuse opponent-favoring trades when you hold space.',
            'Test apparent threats concretely so you do not waste tempos on paranoia.'
        ])
    }),
    fantasyPositionPlanning: Object.freeze({
        minElo: 1100,
        eloBands: Object.freeze(['1000-1300', '1300-1600']),
        habit: 'Picture where your pieces would love to sit in two or three moves, then play the cleanest short operation to build that setup.',
        catAndMouseHabit: 'When the opponent has no counterplay, improve every piece patiently and open a second weakness rather than rushing a risky lunge.'
    }),
    clockManagement: Object.freeze({
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300', '1300-1600']),
        timeTroubleRule: 'Under thirty seconds, prioritize king safety, one-move opponent checks, and solid developing or simplifying moves over deep calculation.',
        habitByBand: Object.freeze({
            '0-600': 'Take two calm seconds before every click to scan king safety and free captures rather than rushing moves.',
            '600-1000': 'Invest clock time on forcing checks, captures, and threats rather than routine moves so you stay accurate without flagging.',
            '1000-1300': 'Spend your time on irreversible trades and pawn breaks, play routine improvements briskly, and never skip opponent-check scans in time pressure.',
            '1300-1600': 'Budget deep thought for structural pivots and imbalance shifts, then switch to crisp safety and opponent-check scans before a time scramble hits.'
        })
    }),
    tiltAndRageQueueReset: Object.freeze({
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300', '1300-1600']),
        habit: 'After a tough blunder or two quick losses, step away from the rematch button for a brief reset before queueing again.',
        inGameResetPhrasing: 'Drop the last move completely—take one steady breath and focus only on the simplest safe square on the board right now.',
        multiGameResetPhrasing: 'Rough stretch—skip the instant rematch, step away for five minutes to clear the sting, and come back fresh for the next game.',
        signals: Object.freeze([
            'rapid_rematch_after_losses',
            'accelerating_click_pace_after_blunder',
            'self_critical_chat',
            'consecutive_blunder_cluster'
        ])
    }),
    neverResignClubHabit: Object.freeze({
        eloBands: Object.freeze(['0-600', '600-1000', '1000-1300']),
        habit: 'Stay in the game even after a material drop—active counterplay, stalemate resources, and opponent slips turn lost club games around constantly.'
    })
});

// ---------------------------------------------------------------------------
// Elo-Calibrated Single-Sentence Transferable Habit Matrix & Unified Selector
// ---------------------------------------------------------------------------

const CONCEPT_FAMILY_HABITS = Object.freeze({
    check_escape: Object.freeze({
        '0-600': 'When in check, test Capture, Block, or Run in order—and remember a knight check leaps over blockers, so only capturing it or moving your king works.',
        '600-1000': 'Check Capture, Block, or Run in order when in check, remembering that knight checks cannot be blocked and double checks force a king move.',
        '1000-1300': 'When answering check, compare capturing, blocking, and king escapes to choose the reply that keeps your pieces coordinated and avoids pins.',
        '1300-1600': 'Evaluate every legal check escape—capture, block, or king move—for counter-attacking tempo and hidden defensive geometry before conceding initiative.'
    }),
    blunder_prevention: Object.freeze({
        '0-600': 'Look both ways like crossing a street before every move: see what their last move attacks and confirm your target square is safe.',
        '600-1000': 'Pause to look both ways at their last move, count attackers versus defenders cheapest-first, and skip hope-chess moves that rely on them missing replies.',
        '1000-1300': 'Verify what your moving piece leaves unguarded and scan opponent forcing checks and captures at the end of your line before committing.',
        '1300-1600': 'Run a disciplined two-sided tactical safety check—loose pieces, departing-square duties, and opponent forcing replies—before committing to any strategic operation.'
    }),
    defense: Object.freeze({
        '0-600': 'When a piece is attacked, check all five rescues—Capture, Interpose, Evade, Protect, or Counterattack—instead of rushing to retreat.',
        '600-1000': 'When a piece is attacked, scan Danger Levels and the five rescues (Capture, Interpose, Evade, Protect, Counterattack) to see if a bigger counter-threat beats running.',
        '1000-1300': 'Meet enemy threats with concrete skepticism—test whether a counter-threat, in-between check, or active defense outperforms a passive retreat.',
        '1300-1600': 'Challenge threats concretely rather than retreating on faith, preferring active counter-threats or prophylaxis that neutralize their agenda without losing tempo.'
    }),
    tactics: Object.freeze({
        '0-600': 'Before choosing a quiet move, look for free unguarded pieces, simple checks, and two-for-one forks where one piece attacks two targets.',
        '600-1000': 'Scan Checks, Captures, and Attacks for both sides every turn, starting with the check that leaves the fewest replies and checking Danger Levels first.',
        '1000-1300': 'Before snap-recapturing or settling for a quiet move, run a forcing check-capture-attack scan for an in-between check, deflection, or uncovered attack.',
        '1300-1600': 'Calculate forcing sequences one ply past the obvious recapture to spot zwischenzugs, overloaded defenders, and tactical exceptions to general rules.'
    }),
    opening: Object.freeze({
        '0-600': 'Put a pawn in the center, bring out every knight and bishop once before moving the queen, and tuck your king safely away by castling.',
        '600-1000': 'Claim the center, develop knights and bishops toward active squares, castle early, and defend threatened center pawns before chasing an early enemy queen.',
        '1000-1300': 'Keep central tension unless a capture wins a clear edge, and connect your opening piece placement directly to your middlegame pawn breaks.',
        '1300-1600': 'Treat the opening as a bargain over imbalances—know which structural or dynamic edge you gained and punish an uncastled king by opening central lines.'
    }),
    trading: Object.freeze({
        '0-600': 'Count who has more helpers pointing at a square before trading, and avoid swapping a stronger piece for a cheaper one.',
        '600-1000': 'Swap pieces when ahead or under heavy attack, keep pieces when behind, and avoid trading two active minor pieces for an inactive rook and pawn.',
        '1000-1300': 'Never trade on autopilot—state one clear positional gain left on the board, trade your worst piece for their best, and avoid trades when ahead in space.',
        '1300-1600': 'Drive trades by imbalances: trade minor pieces against an isolated queen pawn while keeping heavy pieces, keep pieces when ahead in space, and avoid opposite-colored bishop endgames when up a pawn.'
    }),
    imbalances: Object.freeze({
        '0-600': 'Wake up whichever piece is still stuck on the back row and team two pieces up on the same weak target.',
        '600-1000': 'Spot which of your pieces has the least room and reroute it onto an open lane or an unguarded weak square near their camp.',
        '1000-1300': 'Let board differences guide a short two-to-three-move operation—play on the wing your pawns point toward and improve your worst piece onto a strong outpost or open file.',
        '1300-1600': 'Read the active imbalances first to match tempo to your edge—strike urgently with dynamic leads, or squeeze patiently and build a second weakness with permanent static edges.'
    }),
    prophylaxis: Object.freeze({
        '0-600': 'Before playing your own idea, look both ways and ask what your opponent is trying to grab or checkmate on their very next turn.',
        '600-1000': 'Pause before moving to ask what your opponent wants next, and shut down their main threat or attack before pushing your own plan.',
        '1000-1300': 'Before launching your own plan, pause and ask what your opponent wants if it were their turn again.',
        '1300-1600': 'Before launching your own plan, pause and ask what your opponent wants if it were their turn again.'
    }),
    king_safety: Object.freeze({
        '0-600': 'Castle early to tuck your king behind intact pawns, and avoid pushing the pawns right in front of your king without a clear reason.',
        '600-1000': 'Keep your castled king shield balanced across square colors, create a tiny escape window against back-rank rooks, and never castle blindly into a pawn storm.',
        '1000-1300': 'Treat an uncastled central king as top priority by blocking castling and opening central files, while keeping your own king shield intact against counterplay.',
        '1300-1600': 'Weigh king safety alongside every wing lunge—open the center ruthlessly against a stranded king, and consolidate your own king shelter before harvesting static weaknesses.'
    }),
    endgame: Object.freeze({
        '0-600': 'Bring your king out to help your pawns, keep your pieces guarded, and push passed pawns carefully toward promotion.',
        '600-1000': 'Lead with your king in front of your passed pawn, check the Rule of the Square, and keep your remaining pieces active.',
        '1000-1300': 'Activate your king toward the center, put rooks behind passed pawns, and use an outside passed pawn as a decoy to pull defenders away.',
        '1300-1600': 'Apply exact endgame checkpoints—active king, rook behind the passer, Philidor and Lucena technique, and avoiding drawn opposite-colored bishop liquidations when ahead.'
    }),
    clock: PROPHYLAXIS_AND_REALTIME_HABITS.clockManagement.habitByBand,
    mindset: Object.freeze({
        '0-600': 'Never give up after dropping a piece—take a calm breath, focus on one safe square right now, and keep playing for counterplay.',
        '600-1000': 'Drop the last mistake immediately, take a two-second breath before clicking, and step away from the rematch button after back-to-back losses.',
        '1000-1300': 'Reset to the present board without judging the last move, and take a five-minute break instead of rage-queueing after a rough streak.',
        '1300-1600': 'Play the board rather than your tilt or the opponent\'s rating—protect flow on good streaks and step away from instant rematches after consecutive losses.'
    })
});

const CONCEPT_FAMILY_ALIASES = Object.freeze({
    'check': 'check_escape',
    'check-escape': 'check_escape',
    'in-check': 'check_escape',
    'knight-check': 'check_escape',
    'safety': 'blunder_prevention',
    'blunder': 'blunder_prevention',
    'blunder-prevention': 'blunder_prevention',
    'hanging': 'blunder_prevention',
    'hanging-piece': 'blunder_prevention',
    'loose-pieces': 'blunder_prevention',
    'opponent-intent': 'blunder_prevention',
    'street-crossing': 'blunder_prevention',
    'hope-chess': 'blunder_prevention',
    'ciepc': 'defense',
    'attacked-piece': 'defense',
    'danger-levels': 'defense',
    'counterattack': 'defense',
    'cca': 'tactics',
    'fork': 'tactics',
    'pin': 'tactics',
    'skewer': 'tactics',
    'discovered-attack': 'tactics',
    'zwischenzug': 'tactics',
    'forcing-moves': 'tactics',
    'tactical-win': 'tactics',
    'winning-capture': 'tactics',
    'development': 'opening',
    'early-queen': 'opening',
    'castling': 'opening',
    'center': 'opening',
    'trade': 'trading',
    'trades': 'trading',
    'bad-trade': 'trading',
    'simplification': 'trading',
    'tension': 'trading',
    'iqp-trade': 'trading',
    'opposite-colored-bishops': 'trading',
    'imbalance': 'imbalances',
    'positional': 'imbalances',
    'strategy': 'imbalances',
    'plan': 'imbalances',
    'planning': 'imbalances',
    'pawn-structure': 'imbalances',
    'space': 'imbalances',
    'outpost': 'imbalances',
    'minor-pieces': 'imbalances',
    'statics-vs-dynamics': 'imbalances',
    'fantasy-position': 'imbalances',
    'counterplay': 'prophylaxis',
    'stop-plan': 'prophylaxis',
    'opponent-plan': 'prophylaxis',
    'king-safety': 'king_safety',
    'king-shield': 'king_safety',
    'king-shield-weakening': 'king_safety',
    'back-rank': 'king_safety',
    'back-rank-mate': 'king_safety',
    'uncastled-king': 'king_safety',
    'stalemate': 'endgame',
    'accidental-stalemate': 'endgame',
    'checkmate': 'endgame',
    'opposition': 'endgame',
    'rook-endgame': 'endgame',
    'passed-pawn': 'endgame',
    'endgame-passive-king': 'endgame',
    'time': 'clock',
    'time-trouble': 'clock',
    'time-management': 'clock',
    'clock-management': 'clock',
    'tilt': 'mindset',
    'tilt-spiral': 'mindset',
    'rage-queue': 'mindset',
    'emotion': 'mindset',
    'reset': 'mindset',
    'flow': 'mindset',
    'inner-game': 'mindset'
});

function resolveConceptFamily({ conceptFamily, motif, emotionalState, eloBand }) {
    const tryNormalize = raw => {
        if(!raw || typeof raw !== 'string') return null;
        const cleaned = raw.trim().toLowerCase();
        const underscore = cleaned.replace(/[\s-]+/g, '_');
        if(CONCEPT_FAMILY_HABITS[underscore]) return underscore;
        const hyphen = cleaned.replace(/[\s_]+/g, '-');
        if(CONCEPT_FAMILY_ALIASES[hyphen]) return CONCEPT_FAMILY_ALIASES[hyphen];
        if(CONCEPT_FAMILY_ALIASES[underscore]) return CONCEPT_FAMILY_ALIASES[underscore];
        return null;
    };

    const explicit = tryNormalize(conceptFamily);
    if(explicit) return explicit;

    const fromMotif = tryNormalize(motif);
    if(fromMotif) return fromMotif;

    if(getTradeRule(motif)) return 'trading';
    if(getImbalanceGuidance(motif)) return 'imbalances';
    const analogy = getBeginnerAnalogy(motif);
    if(analogy) {
        if(analogy.id === 'check_escape_filter') return 'check_escape';
        if(analogy.id === 'ciepc_defense_menu' || analogy.id === 'danger_levels') return 'defense';
        if(analogy.id === 'team_sport_opening') return 'opening';
        if(analogy.id === 'stalemate_safe_box') return 'endgame';
        return 'blunder_prevention';
    }

    if(emotionalState === 'time_trouble') return 'clock';
    if(emotionalState === 'tilt_spiral' || emotionalState === 'shocking_blunder' || emotionalState === 'in_the_zone_flow') {
        return 'mindset';
    }

    if(eloBand === '0-600') return 'blunder_prevention';
    if(eloBand === '600-1000') return 'tactics';
    if(eloBand === '1000-1300') return 'prophylaxis';
    return 'imbalances';
}

function defaultAnalogyForContext(eloBand, family, motif, oppHasLoneKing = false) {
    const direct = getBeginnerAnalogy(motif);
    if(direct && direct.eloBands.includes(eloBand)) return direct;
    if(eloBand !== '0-600' && eloBand !== '600-1000') return null;
    if(family === 'check_escape') return BEGINNER_ANALOGIES.check_escape_filter;
    if(family === 'blunder_prevention') return eloBand === '0-600'
        ? BEGINNER_ANALOGIES.street_crossing_check
        : BEGINNER_ANALOGIES.anti_hope_chess_count_defenders;
    if(family === 'defense') return eloBand === '0-600'
        ? BEGINNER_ANALOGIES.ciepc_defense_menu
        : BEGINNER_ANALOGIES.danger_levels;
    if(family === 'opening') return BEGINNER_ANALOGIES.team_sport_opening;
    if(family === 'endgame') return oppHasLoneKing ? BEGINNER_ANALOGIES.stalemate_safe_box : null;
    if(family === 'trading') return BEGINNER_ANALOGIES.anti_hope_chess_count_defenders;
    return null;
}

export function getPedagogyGuidance({
    eloBand = DEFAULT_ELO_BAND,
    motif = null,
    emotionalState = 'steady_focus',
    conceptFamily = null,
    oppHasLoneKing = false
} = {}) {
    const band = normalizeEloBand(eloBand);
    const curriculum = ELO_CURRICULUM[band];
    const emotionKey = EMOTIONAL_CALIBRATION[emotionalState] ? emotionalState : 'steady_focus';
    const calibration = EMOTIONAL_CALIBRATION[emotionKey];
    const resolvedFamily = resolveConceptFamily({ conceptFamily, motif, emotionalState: emotionKey, eloBand: band });

    const matchedMisconception = getMisconception(motif);
    const analogy = defaultAnalogyForContext(band, resolvedFamily, motif, Boolean(oppHasLoneKing));
    const isAdvancedBand = band === '1000-1300' || band === '1300-1600';

    let imbalanceRule = getImbalanceGuidance(motif) || getImbalanceGuidance(conceptFamily);
    if(imbalanceRule && !imbalanceRule.eloBands.includes(band)) imbalanceRule = null;
    if(!imbalanceRule && isAdvancedBand && resolvedFamily === 'imbalances') {
        imbalanceRule = band === '1300-1600'
            ? IMBALANCE_GUIDANCE.statics_vs_dynamics
            : IMBALANCE_GUIDANCE.superior_minor_piece;
    }

    let tradeRule = getTradeRule(motif) || getTradeRule(conceptFamily);
    if(tradeRule && !tradeRule.eloBands.includes(band)) tradeRule = null;
    if(!tradeRule && resolvedFamily === 'trading') {
        if(band === '1300-1600') tradeRule = TRADE_RULES.trade_worst_for_best;
        else if(band === '1000-1300') tradeRule = TRADE_RULES.verbal_trade_justification;
        else if(band === '600-1000') tradeRule = TRADE_RULES.two_minors_over_rook_and_pawn;
    }
    if(!tradeRule && imbalanceRule?.id === 'space' && isAdvancedBand) {
        tradeRule = TRADE_RULES.space_advantage_keep_pieces;
    }

    const prophylaxisCue = (isAdvancedBand && (resolvedFamily === 'prophylaxis' || resolvedFamily === 'imbalances' || resolvedFamily === 'defense'))
        ? PROPHYLAXIS_AND_REALTIME_HABITS.prophylaxis.coachingRule
        : null;

    let realtimeHabit = null;
    if(emotionKey === 'time_trouble' || resolvedFamily === 'clock') {
        realtimeHabit = emotionKey === 'time_trouble'
            ? PROPHYLAXIS_AND_REALTIME_HABITS.clockManagement.timeTroubleRule
            : PROPHYLAXIS_AND_REALTIME_HABITS.clockManagement.habitByBand[band];
    } else if(emotionKey === 'tilt_spiral' || resolvedFamily === 'mindset') {
        realtimeHabit = PROPHYLAXIS_AND_REALTIME_HABITS.tiltAndRageQueueReset.multiGameResetPhrasing;
    } else if(emotionKey === 'shocking_blunder') {
        realtimeHabit = PROPHYLAXIS_AND_REALTIME_HABITS.tiltAndRageQueueReset.inGameResetPhrasing;
    }

    const directTrade = getTradeRule(motif) || getTradeRule(conceptFamily);
    const directImbalance = getImbalanceGuidance(motif) || getImbalanceGuidance(conceptFamily);
    const directAnalogy = getBeginnerAnalogy(motif) || getBeginnerAnalogy(conceptFamily);

    let habit = CONCEPT_FAMILY_HABITS[resolvedFamily]?.[band] || CONCEPT_FAMILY_HABITS.blunder_prevention[band];
    if(isAdvancedBand && tradeRule && directTrade) {
        habit = tradeRule.coachHabit;
    } else if(isAdvancedBand && imbalanceRule && directImbalance) {
        habit = imbalanceRule.coachHabit;
    } else if(!isAdvancedBand && directAnalogy && analogy) {
        habit = (directAnalogy.id === 'stalemate_safe_box' && !oppHasLoneKing && !/\b(?:stalemate|lone[- ]?king|shrinking[- ]?box)\b/i.test(String(motif || '')))
            ? CONCEPT_FAMILY_HABITS.endgame[band]
            : analogy.habit;
    } else if(!isAdvancedBand && resolvedFamily === 'endgame' && oppHasLoneKing) {
        habit = BEGINNER_ANALOGIES.stalemate_safe_box.habit;
    } else if(emotionKey === 'time_trouble' && !conceptFamily && !motif) {
        habit = PROPHYLAXIS_AND_REALTIME_HABITS.clockManagement.timeTroubleRule;
    } else if(emotionKey === 'tilt_spiral' && !conceptFamily && !motif) {
        habit = PROPHYLAXIS_AND_REALTIME_HABITS.tiltAndRageQueueReset.habit;
    }

    let socraticNudge;
    if(emotionKey === 'tilt_spiral' || emotionKey === 'shocking_blunder') {
        socraticNudge = 'What is the one calm square or defender that stabilizes things right now?';
    } else if(emotionKey === 'cognitive_overload') {
        socraticNudge = 'Just looking at their last move, which single piece of yours needs attention first?';
    } else if(prophylaxisCue && resolvedFamily === 'prophylaxis') {
        socraticNudge = prophylaxisCue;
    } else if(matchedMisconception) {
        socraticNudge = matchedMisconception.socraticNudge;
    } else if(resolvedFamily === 'trading') {
        socraticNudge = pickSocraticNudge('tradeoff');
    } else if(resolvedFamily === 'imbalances' || resolvedFamily === 'opening') {
        socraticNudge = pickSocraticNudge('plan');
    } else if(resolvedFamily === 'blunder_prevention' || resolvedFamily === 'defense') {
        socraticNudge = pickSocraticNudge('opponent_intent');
    } else {
        socraticNudge = pickSocraticNudge('focus');
    }

    const maxWords = Math.max(12, Math.min(calibration.maxCap, Math.round(curriculum.maxWords * calibration.wordMultiplier)));

    return Object.freeze({
        eloBand: band,
        conceptFamily: resolvedFamily,
        habit: calibrateEloRegisterText(habit, band),
        analogy,
        vocabulary: PLAIN_ENGLISH_VOCABULARY[band] || null,
        imbalanceRule: isAdvancedBand ? imbalanceRule : null,
        tradeRule,
        prophylaxisCue,
        realtimeHabit: realtimeHabit ? calibrateEloRegisterText(realtimeHabit, band) : realtimeHabit,
        socraticNudge: calibrateEloRegisterText(socraticNudge, band),
        avoidJargon: curriculum.avoidJargon,
        maxWords,
        toneNote: calibration.toneNote
    });
}

export function calibrateEloRegisterText(text = '', eloBand = DEFAULT_ELO_BAND) {
    const raw = String(text || '');
    if(!raw) return raw;
    let isAtLeast1000 = false;
    if(typeof eloBand === 'number' && Number.isFinite(eloBand) && eloBand > 0) {
        isAtLeast1000 = eloBand >= 1000;
    } else if(typeof eloBand === 'string' && /^\s*\d{3,4}\s*$/.test(eloBand)) {
        isAtLeast1000 = Number(eloBand.trim()) >= 1000;
    } else {
        const band = normalizeEloBand(eloBand);
        isAtLeast1000 = band === '1000-1300' || band === '1300-1600';
    }
    if(!isAtLeast1000) return raw;

    return raw
        .replace(/Look\s+both\s+ways\s+like\s+crossing\s+a\s+street\s+before\s+every\s+move[^.!?]*[.!?]?/gi,
            'Always verify opponent threats and recapture safety before committing to a tactical move.')
        .replace(/\bpause\s+like\s+crossing\s+a\s+street\s+and\s+look\s+at\b/gi,
            'pause to verify')
        .replace(/\blike\s+crossing\s+a\s+street\b/gi, 'before committing')
        .replace(/\bundeveloped\s+(opponent\s+)?piece\s+still\s+sleeping\s+on\s+the\s+back\s+rank\b/gi,
            (_, opp) => `undeveloped ${opp || ''}piece on the back rank`)
        .replace(/\bwhile\s+teammates\s+are\s+still\s+sleeping\s+on\s+the\s+back\s+rank\b/gi,
            'while your pieces are still undeveloped on the back rank')
        .replace(/\bother\s+pieces\s+sleeping\s+on\s+the\s+back\s+rank\b/gi,
            'other pieces undeveloped on the back rank')
        .replace(/\bstill\s+sleeping\s+on\s+the\s+back\s+rank\b/gi,
            'still undeveloped on the back rank')
        .replace(/\bsleeping\s+on\s+the\s+back\s+rank\b/gi,
            'undeveloped on the back rank')
        .replace(/\ba\s+sleeping\s+(minor\s+piece|knight|bishop|rook|piece)\b/gi,
            'an undeveloped $1')
        .replace(/\ba\s+sleeping\s+teammate\b/gi, 'an undeveloped piece')
        .replace(/\bsleeping\s+teammates\b/gi, 'undeveloped pieces')
        .replace(/\bsleeping\s+teammate\b/gi, 'undeveloped piece')
        .replace(/\bsleeping\s+(minor\s+pieces?|pieces?|knights?|bishops?|rooks?)\b/gi, 'undeveloped $1')
        .replace(/\ba\s+undeveloped\b/gi, 'an undeveloped');
}
