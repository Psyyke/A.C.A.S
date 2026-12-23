// Plain-English Chess Glossary & Unified Clickable Term Matcher for Pena.
// Covers recurring chess jargon Pena uses that does not have its own full board lesson,
// while giving priority to the 38 interactive Concept Lessons in concept-demos.js.

import { CONCEPT_DEMOS, findConceptMentions } from './concept-demos.js';

export const CHESS_GLOSSARY = Object.freeze([
    {
        id: 'flank_pawn_grab',
        title: 'Flank Pawn Grab',
        questionLabel: 'a flank pawn grab',
        summary: 'Capturing a side pawn (on the a, b, g, or h files) early instead of developing pieces or fighting for the center.',
        explanation: 'A flank pawn grab is taking a side pawn on the edge files (a, b, g, or h) before your pieces are developed and your king is safe. It often costs valuable tempo and lets your opponent open lines straight at your king.',
        relatedDemoId: 'tempo',
        aliases: ['flank pawn grabs', 'flank pawn grab', 'flank pawns', 'flank pawn', 'pawn grabs', 'pawn grab', 'poisoned pawn', 'poisoned pawns']
    },
    {
        id: 'forcing_tactic',
        title: 'Forcing Move / Tactic',
        questionLabel: 'a forcing tactic',
        summary: 'A check, capture, or direct threat that leaves your opponent with almost no choice in how to reply.',
        explanation: 'A forcing tactic or forcing move is a check, capture, or major threat that limits your opponent to only one or two legal replies. Checking forcing moves first makes calculation much easier because you do not have to guess dozens of quiet answers.',
        relatedDemoId: 'fork',
        aliases: ['forcing tactics', 'forcing tactic', 'forcing moves', 'forcing move', 'forcing sequence', 'forcing line', 'forcing play', 'forcing follow-up', 'forcing shot']
    },
    {
        id: 'pawn_lever',
        title: 'Pawn Lever',
        questionLabel: 'a pawn lever',
        summary: 'A pawn push that contacts an enemy pawn, offering a trade to open files or undermine a pawn chain.',
        explanation: 'A pawn lever is a pawn push that attacks an opponent pawn head-on so a trade becomes possible. Good levers open files for your rooks and crack open locked centers or castled king shelters.',
        relatedDemoId: 'pawn_break',
        aliases: ['pawn levers', 'pawn lever']
    },
    {
        id: 'counterplay',
        title: 'Counterplay',
        questionLabel: 'counterplay',
        summary: 'Creating your own active threats so your opponent cannot attack you freely.',
        explanation: 'Counterplay means creating active threats of your own instead of sitting passively and waiting to be attacked. Even in a tough position, counterplay forces your opponent to spend turns defending and makes it much harder for them to convert.',
        relatedDemoId: null,
        aliases: ['active counterplay', 'counterplay']
    },
    {
        id: 'initiative',
        title: 'Initiative',
        questionLabel: 'the initiative',
        summary: 'Holding the momentum by making threats that force your opponent to react to you.',
        explanation: 'Having the initiative means you are the one asking questions and making threats while your opponent has to respond. It is temporary, so you either convert it into material, a safer king, or a better structure before it fades.',
        relatedDemoId: 'tempo',
        aliases: ['the initiative', 'initiative']
    },
    {
        id: 'imbalance',
        title: 'Imbalance',
        questionLabel: 'an imbalance',
        summary: 'Any structural or piece difference between the two sides, like bishop vs knight, open files, or pawn structure.',
        explanation: 'An imbalance is any concrete difference between White and Black, such as having the bishop pair, a safer king, an open file, or a better pawn structure. Good plans come from playing toward the imbalances that favor your side.',
        relatedDemoId: 'bishop_pair',
        aliases: ['imbalances', 'imbalance']
    },
    {
        id: 'coordination',
        title: 'Piece Coordination',
        questionLabel: 'piece coordination',
        summary: 'Pieces defending each other and aiming at the same key squares or targets together.',
        explanation: 'Piece coordination means your pieces work as a team, defending one another and aiming at the same squares without getting in each other\'s way. Well-coordinated pieces often beat a bigger army of scattered pieces.',
        relatedDemoId: 'battery',
        aliases: ['piece coordination', 'coordination']
    },
    {
        id: 'rook_lift',
        title: 'Rook Lift',
        questionLabel: 'a rook lift',
        summary: 'Moving a rook up to the 3rd or 4th rank (or 6th/5th for Black) so it can swing sideways into the attack.',
        explanation: 'A rook lift brings a rook up in front of your own pawns (often to the 3rd or 6th rank) so it can slide horizontally across the board. It is a classic way to join a kingside attack when the vertical files are still blocked.',
        relatedDemoId: 'open_file',
        aliases: ['rook lifts', 'rook lift']
    },
    {
        id: 'pawn_structure',
        title: 'Pawn Structure',
        questionLabel: 'pawn structure',
        summary: 'The skeleton of pawns on the board, which decides where pieces belong and which squares stay weak.',
        explanation: 'Pawn structure is the overall layout of pawns for both sides. Because pawns can never move backward, their shape decides which files open, where outposts appear, and which side has the better endgame.',
        relatedDemoId: 'pawn_chain',
        aliases: ['pawn structure', 'pawn structures']
    },
    {
        id: 'tension',
        title: 'Pawn Tension',
        questionLabel: 'pawn tension',
        summary: 'Two opposing pawns attacking each other where neither side has captured yet.',
        explanation: 'Tension exists when pawns or pieces are facing off and either side could capture. Keeping the tension often leaves your opponent guessing, while releasing it too early can help them activate a piece for free.',
        relatedDemoId: 'pawn_break',
        aliases: ['pawn tension', 'central tension', 'keep the tension', 'release tension', 'releasing tension', 'tension']
    },
    {
        id: 'simplify',
        title: 'Simplify / Trade Down',
        questionLabel: 'simplifying',
        summary: 'Trading off pieces to reduce complications, usually when you are ahead in material.',
        explanation: 'Simplifying (or trading down) means swapping equal pieces off the board to reach a cleaner position. When you are ahead in material, trading pieces removes your opponent\'s counterplay and makes your extra material easier to win with.',
        relatedDemoId: null,
        aliases: ['trade down', 'trading down', 'simplifying', 'simplifies', 'simplify']
    },
    {
        id: 'half_open_file',
        title: 'Half-Open File',
        questionLabel: 'a half-open file',
        summary: 'A vertical column with none of your own pawns on it, giving your rooks a clear shot at an enemy pawn.',
        explanation: 'A half-open file is a column where your side has no pawn, while your opponent still has one. Putting a rook or queen on a half-open file puts direct pressure on that enemy pawn and the squares in front of it.',
        relatedDemoId: 'open_file',
        aliases: ['half-open files', 'half-open file', 'half open file', 'semi-open file']
    },
    {
        id: 'closed_file',
        title: 'Closed File',
        questionLabel: 'a closed file',
        summary: 'A vertical column blocked by pawns from both sides, limiting rooks until a pawn break opens it.',
        explanation: 'A closed file has pawns from both sides standing on it, blocking rooks and queens from seeing down the column. Rooks usually want to slide onto open or half-open files instead, or wait behind a pawn break.',
        relatedDemoId: 'open_file',
        aliases: ['closed files', 'closed file', 'locked file', 'locked files']
    },
    {
        id: 'long_diagonal',
        title: 'Long Diagonal',
        questionLabel: 'the long diagonal',
        summary: 'The eight-square corner-to-corner diagonals (a1 to h8 and h1 to a8) where bishops have maximum reach.',
        explanation: 'The long diagonals run corner to corner (a1-h8 and h1-a8). A fianchettoed bishop on b2, g2, b7, or g7 controls the center from a safe distance and often aims straight toward the enemy king.',
        relatedDemoId: 'fianchetto',
        aliases: ['long diagonals', 'long diagonal', 'open diagonal', 'open diagonals']
    },
    {
        id: 'key_square',
        title: 'Key Square',
        questionLabel: 'a key square',
        summary: 'A critical square that controls the outcome of a position, especially in pawn endgames or around an outpost.',
        explanation: 'A key square is a decisive square on the board. In middlegames it is often a central square or outpost; in pawn endgames, if your king reaches a key square in front of your pawn, the pawn promotes by force.',
        relatedDemoId: 'opposition',
        aliases: ['key squares', 'key square']
    },
    {
        id: 'compensation',
        title: 'Compensation',
        questionLabel: 'compensation',
        summary: 'Non-material advantages (like king attack, lead in development, or strong pawns) that make up for being down material.',
        explanation: 'Compensation is the active advantage you get in return for sacrificing material, such as a fierce attack on an uncastled king, a huge lead in development, or a dangerous passed pawn.',
        relatedDemoId: null,
        aliases: ['compensation']
    },
    {
        id: 'connected_rooks',
        title: 'Connected Rooks',
        questionLabel: 'connected rooks',
        summary: 'Having both rooks on the same rank with nothing between them so they defend each other.',
        explanation: 'Your rooks are connected when you have castled and cleared the back rank so both rooks see and defend each other. Connected rooks signal that your opening development is complete and you are ready to fight for open files.',
        relatedDemoId: 'open_file',
        aliases: ['connected rooks', 'connect your rooks', 'connect rooks', 'connect the rooks']
    },
    {
        id: 'pawn_storm',
        title: 'Pawn Storm',
        questionLabel: 'a pawn storm',
        summary: 'Pushing a wave of wing pawns toward the opponent\'s castled king to rip open its shelter.',
        explanation: 'A pawn storm is marching your pawns forward on the side where your opponent\'s king is castled, most common in opposite-side castling games. The goal is to force pawn trades that open files for your rooks and queen.',
        relatedDemoId: null,
        aliases: ['pawn storms', 'pawn storm']
    },
    {
        id: 'piece_activity',
        title: 'Piece Activity',
        questionLabel: 'piece activity',
        summary: 'How many useful squares a piece controls and how much pressure it creates.',
        explanation: 'Piece activity measures how useful a piece is, based on its mobility, central reach, and threats. Upgrading your least active piece is one of the most reliable plans when no immediate tactic is on the board.',
        relatedDemoId: null,
        aliases: ['piece activity', 'active pieces', 'active piece', 'passive pieces', 'passive piece']
    },
    {
        id: 'development',
        title: 'Development',
        questionLabel: 'development',
        summary: 'Bringing knights and bishops off the back rank toward the center and castling your king.',
        explanation: 'Development means getting your knights and bishops off their starting squares into active posts, castling your king, and connecting your rooks. Finishing development before launching side attacks keeps you safe from counterstrikes.',
        relatedDemoId: 'tempo',
        aliases: ['unfinished development', 'lead in development', 'development']
    },
    {
        id: 'minority_attack',
        title: 'Minority Attack',
        questionLabel: 'a minority attack',
        summary: 'Pushing fewer pawns (like 2 against 3) into a larger enemy pawn group to create a permanent weak pawn.',
        explanation: 'A minority attack pushes a smaller group of pawns (such as White\'s a- and b-pawns against Black\'s a-, b-, and c-pawns) to force a trade and leave the opponent with an isolated or backward target pawn.',
        relatedDemoId: 'pawn_break',
        aliases: ['minority attack']
    },
    {
        id: 'opposite_side_castling',
        title: 'Opposite-Side Castling',
        questionLabel: 'opposite-side castling',
        summary: 'One king castles kingside while the other castles queenside, turning the game into a fast attack race.',
        explanation: 'Opposite-side castling happens when one player castles kingside and the other castles queenside. Because your own king is safe on the far wing, you can launch a pawn storm at their king without exposing yours, turning the game into a race.',
        relatedDemoId: null,
        aliases: ['opposite-side castling', 'opposite side castling']
    },
    {
        id: 'refutation',
        title: 'Refutation',
        questionLabel: 'a refutation',
        summary: 'The concrete reply that proves a move or sacrifice is faulty and wins an advantage.',
        explanation: 'A refutation is the exact reply that punishes a flawed move, trap, or sacrifice. Always check whether your opponent has a forcing refutation before committing to a sharp line.',
        relatedDemoId: null,
        aliases: ['tactical refutations', 'tactical refutation', 'refutations', 'refutation']
    },
    {
        id: 'interpose',
        title: 'Interpose',
        questionLabel: 'interposing',
        summary: 'Placing a piece or pawn between an attacking slider (queen, rook, or bishop) and its target.',
        explanation: 'To interpose means stepping a piece or pawn onto the line between an enemy queen, rook, or bishop and the piece (or king) it is attacking. You can block a sliding check by interposing, though knights can never be blocked.',
        relatedDemoId: 'pin',
        aliases: ['interposing', 'interposes', 'interposition', 'interpose']
    },
    {
        id: 'pawn_island',
        title: 'Pawn Island',
        questionLabel: 'a pawn island',
        summary: 'A connected group of friendly pawns separated from other friendly pawns by at least one file.',
        explanation: 'A pawn island is a group of friendly pawns on adjacent files separated from your other pawns by an empty file. Fewer pawn islands mean fewer base pawns to defend, which is a big advantage in endgames.',
        relatedDemoId: 'isolated_queen_pawn',
        aliases: ['pawn islands', 'pawn island']
    },
    {
        id: 'pawn_shelter',
        title: 'Pawn Shelter / Shield',
        questionLabel: 'a pawn shelter',
        summary: 'The row of pawns directly in front of your castled king that blocks enemy attacks.',
        explanation: 'A pawn shelter (or pawn shield) is the wall of pawns sitting in front of your castled king (like f2, g2, h2). Keeping those pawns unmoved makes it much harder for enemy pieces to open lines against your king.',
        relatedDemoId: 'luft',
        aliases: ['pawn shelter', 'pawn shield', 'king shelter', 'king cover']
    },
    {
        id: 'pawn_majority',
        title: 'Pawn Majority',
        questionLabel: 'a pawn majority',
        summary: 'Having more pawns than your opponent on one half of the board, which can create a passed pawn.',
        explanation: 'A pawn majority means outnumbering your opponent\'s pawns on one wing (for example 3 vs 2 on the queenside). Advancing a healthy majority in the endgame often produces a decisive passed pawn.',
        relatedDemoId: 'passed_pawn',
        aliases: ['pawn majority', 'queenside majority', 'kingside majority']
    },
    {
        id: 'overprotection',
        title: 'Overprotection',
        questionLabel: 'overprotection',
        summary: 'Defending an important square or pawn with more pieces than strictly needed right now.',
        explanation: 'Overprotection means adding extra defenders to a vital pawn or central square before your opponent piles up on it. It keeps your pieces ready to act elsewhere without worrying about tactical drops.',
        relatedDemoId: 'prophylaxis',
        aliases: ['overprotection', 'overprotects', 'overprotect']
    },
    {
        id: 'sacrifice',
        title: 'Sacrifice',
        questionLabel: 'a sacrifice',
        summary: 'Deliberately giving up material to gain a checkmate attack, strong initiative, or decisive positional edge.',
        explanation: 'A sacrifice is intentionally giving up a piece or pawn in exchange for something bigger, like a forced checkmate, a crushing attack on the enemy king, or an unstoppable passed pawn.',
        relatedDemoId: 'decoy',
        aliases: ['tactical sacrifice', 'exchange sacrifice', 'sacrifices', 'sacrifice']
    },
    {
        id: 'stalemate',
        title: 'Stalemate',
        questionLabel: 'stalemate',
        summary: 'A draw where the side to move is NOT in check but has zero legal moves.',
        explanation: 'Stalemate happens when the player to move is not in check yet has no legal moves left, ending the game immediately in a draw. When you are winning, always leave the enemy king a move or give check; when losing, stalemate can save half a point.',
        relatedDemoId: null,
        aliases: ['stalemates', 'stalemate']
    },
    {
        id: 'perpetual_check',
        title: 'Perpetual Check',
        questionLabel: 'perpetual check',
        summary: 'An endless sequence of checks the opponent cannot escape, forcing a draw by repetition.',
        explanation: 'Perpetual check is when one side can check the enemy king forever with no way to stop it, forcing a draw by threefold repetition. It is a classic defensive resource when down material against an exposed king.',
        relatedDemoId: null,
        aliases: ['perpetual check']
    },
    {
        id: 'space_advantage',
        title: 'Space Advantage',
        questionLabel: 'a space advantage',
        summary: 'Controlling more ranks and squares with your pawns so your pieces maneuver freely while the opponent is cramped.',
        explanation: 'A space advantage means your pawns control more territory on the board, giving your pieces room to swing from wing to wing while the opponent\'s pieces step on each other\'s toes. The cramped side usually wants to trade a pair of pieces to breathe.',
        relatedDemoId: null,
        aliases: ['space advantage', 'central space']
    },
    {
        id: 'loose_piece',
        title: 'Loose / Hanging Piece',
        questionLabel: 'a loose piece',
        summary: 'A piece or pawn that has zero defenders and is vulnerable to forks, double attacks, or direct capture.',
        explanation: 'A loose or hanging piece has no friendly piece defending it. Even when it is not attacked right this second, loose pieces are magnets for forks, discovered attacks, and sudden tactical shots.',
        relatedDemoId: 'fork',
        aliases: ['loose pieces', 'loose piece', 'loose targets', 'loose target', 'hanging piece', 'hanging pieces']
    },
    {
        id: 'knight_on_rim',
        title: 'Knight on the Rim',
        questionLabel: 'a knight on the rim',
        summary: 'A knight on the a- or h-file, where it controls at most 4 squares instead of up to 8 in the center.',
        explanation: 'A knight on the edge of the board (the a- or h-file) only reaches 2 to 4 squares, half as many as a centralized knight. Unless it has a concrete tactical job there, rerouting it back toward the center almost always pays off.',
        relatedDemoId: 'knight_outpost',
        aliases: ['knight on the rim', 'off the rim']
    },
    {
        id: 'recapture',
        title: 'Recapture',
        questionLabel: 'a recapture',
        summary: 'Capturing back on the same square right after your opponent takes one of your pieces or pawns.',
        explanation: 'A recapture is taking back on the square where your opponent just captured. Choosing which piece or pawn recaptures matters a lot because it shapes your pawn structure, open files, and piece activity.',
        relatedDemoId: null,
        aliases: ['recaptures', 'recapturing', 'recapture']
    },
    {
        id: 'en_passant',
        title: 'En Passant',
        questionLabel: 'en passant',
        summary: 'A special pawn capture when an enemy pawn advances two squares past your pawn on the 5th (or 4th) rank.',
        explanation: 'En passant lets your pawn capture an enemy pawn that just jumped two squares from its starting rank and landed right beside yours, as if it had only moved one square. You must play it on the very next turn or lose the right.',
        relatedDemoId: null,
        aliases: ['en passant']
    },
    {
        id: 'centralize',
        title: 'Centralization',
        questionLabel: 'centralizing',
        summary: 'Placing pieces or the endgame king near the center squares (d4, e4, d5, e5) for maximum reach.',
        explanation: 'Centralizing means bringing pieces (and your king in the endgame) toward the center of the board. From central squares, pieces reach both wings quickly and exert far more influence than from the edges.',
        relatedDemoId: null,
        aliases: ['centralization', 'centralizing', 'centralizes', 'centralize', 'central control']
    },
    {
        id: 'doubled_pawns',
        title: 'Doubled Pawns',
        questionLabel: 'doubled pawns',
        summary: 'Two friendly pawns stacked on the same file after a capture, where neither can defend the other.',
        explanation: 'Doubled pawns sit one behind the other on the same file. They cannot protect each other and can become slow targets in an endgame, though sometimes the open file next to them gives good rook play.',
        relatedDemoId: 'isolated_queen_pawn',
        aliases: ['doubled pawns', 'doubled pawn', 'doubled a-pawns', 'doubled b-pawns', 'doubled c-pawns', 'doubled d-pawns', 'doubled e-pawns', 'doubled f-pawns', 'doubled g-pawns', 'doubled h-pawns']
    },
    {
        id: 'backward_pawn',
        title: 'Backward Pawn',
        questionLabel: 'a backward pawn',
        summary: 'A pawn left behind its neighbors that cannot safely advance because an enemy pawn or piece controls the square in front.',
        explanation: 'A backward pawn has fallen behind the friendly pawns on neighboring files and cannot step forward safely. On a half-open file, it becomes a stationary target for enemy rooks, and the square right in front of it is often a great outpost.',
        relatedDemoId: 'knight_outpost',
        aliases: ['backward pawns', 'backward pawn']
    },
    {
        id: 'bad_bishop',
        title: 'Bad Bishop / Good Bishop',
        questionLabel: 'a bad bishop',
        summary: 'A bishop hemmed in by its own pawns sitting on the same color squares.',
        explanation: 'A bad bishop is blocked by its own pawns on the same color squares, turning it into a tall pawn. You fix a bad bishop by moving it outside your pawn chain, trading it for an active enemy piece, or shifting pawns onto the opposite color.',
        relatedDemoId: 'bad_bishop',
        aliases: ['bad bishop', 'good bishop']
    },
    {
        id: 'outside_passed_pawn',
        title: 'Outside Passed Pawn',
        questionLabel: 'an outside passed pawn',
        summary: 'A passed pawn on the edge of the board that lures the enemy king away from the rest of the pawns.',
        explanation: 'An outside passed pawn sits near the side of the board away from the main pawn cluster. In endgames it acts as a decoy: the enemy king has to walk over to stop it, letting your king scoop up their pawns on the other side.',
        relatedDemoId: 'passed_pawn',
        aliases: ['outside passed pawn', 'outside passer']
    },
    {
        id: 'protected_passed_pawn',
        title: 'Protected Passed Pawn',
        questionLabel: 'a protected passed pawn',
        summary: 'A passed pawn guarded by another friendly pawn, tying down the enemy king permanently.',
        explanation: 'A protected passed pawn is backed up by a friendly pawn so the opponent cannot simply take it with their king. It acts as a permanent trump card in endgames because your king is free to roam while theirs stays tied down.',
        relatedDemoId: 'passed_pawn',
        aliases: ['protected passed pawn']
    },
    {
        id: 'double_attack',
        title: 'Double Attack',
        questionLabel: 'a double attack',
        summary: 'Attacking two targets on the same move so the opponent cannot save both at once.',
        explanation: 'A double attack threatens two separate targets at the same time, either with one piece (a fork) or by uncovering a second attacker behind the moving piece. Since your opponent can only make one move per turn, one target usually falls.',
        relatedDemoId: 'fork',
        aliases: ['double-attack', 'double attack']
    },
    {
        id: 'discovered_check',
        title: 'Discovered Check',
        questionLabel: 'a discovered check',
        summary: 'Moving one piece out of the way so a rook, bishop, or queen behind it gives check.',
        explanation: 'A discovered check happens when you move a piece off a line and uncover a check from a rook, bishop, or queen behind it. Because the opponent must deal with the check first, the moving piece gets a free turn to capture or attack something else.',
        relatedDemoId: 'discovered_attack',
        aliases: ['discovered checks', 'discovered check']
    },
    {
        id: 'removing_defender',
        title: 'Removing the Defender',
        questionLabel: 'removing the defender',
        summary: 'Capturing or chasing away the key piece that is guarding an important square or target.',
        explanation: 'Removing the defender means eliminating or driving off the piece responsible for guarding another piece or checkmate square. Once the guard is gone, the target behind it drops right away.',
        relatedDemoId: 'overloaded_defender',
        aliases: ['removing the defender', 'remove the defender']
    },
    {
        id: 'in_between_move',
        title: 'In-Between Move (Zwischenzug)',
        questionLabel: 'an in-between move',
        summary: 'Slipping in a stronger forcing move (often a check) before playing an expected recapture.',
        explanation: 'An in-between move (zwischenzug) is inserting an unexpected forcing move, usually a check or threat against the queen, before making an obvious recapture. It often wins extra material or improves your position for free.',
        relatedDemoId: 'zwischenzug',
        aliases: ['in-between move', 'between-move']
    },
    {
        id: 'blunder',
        title: 'Blunder',
        questionLabel: 'a blunder',
        summary: 'A serious mistake that drops material, walks into checkmate, or swings the game decisively.',
        explanation: 'A blunder is a big error that gives away a piece, misses a forced checkmate, or turns a good position into a losing one. A quick scan for opponent checks, captures, and threats before moving prevents most blunders.',
        relatedDemoId: null,
        aliases: ['blunders', 'blunder']
    },
    {
        id: 'inaccuracy',
        title: 'Inaccuracy',
        questionLabel: 'an inaccuracy',
        summary: 'A slightly imprecise move that does not lose immediately but lets go of some advantage or initiative.',
        explanation: 'An inaccuracy is a small slip that does not drop a piece on the spot, but gives back part of your edge or hands your opponent an easier plan. Unlike a blunder, the game is still very playable afterward.',
        relatedDemoId: null,
        aliases: ['inaccuracies', 'inaccuracy']
    },
    {
        id: 'exposed_king',
        title: 'Exposed King / King Safety',
        questionLabel: 'king safety',
        summary: 'How well your king is shielded from checks and open files by pawns and nearby defenders.',
        explanation: 'King safety measures how protected your king is from enemy attacks. An exposed king sitting in the center or behind missing shelter pawns gives the opponent tactical targets and forcing checks.',
        relatedDemoId: 'luft',
        aliases: ['exposed king', 'king safety', 'uncastled king']
    },
    {
        id: 'back_rank_corridor',
        title: 'Back-Rank Corridor',
        questionLabel: 'a back-rank corridor',
        summary: 'When a king on the 1st or 8th rank is boxed in by its own pawns with no escape square forward.',
        explanation: 'A back-rank corridor happens when your castled king is trapped on the edge rank behind its own unmoved pawns. If an enemy rook or queen lands on that rank unchallenged, it delivers back-rank checkmate.',
        relatedDemoId: 'back_rank_mate',
        aliases: ['back-rank corridor', 'closed corridor']
    },
    {
        id: 'promotion',
        title: 'Pawn Promotion',
        questionLabel: 'promotion',
        summary: 'Advancing a pawn all the way to the 8th (or 1st) rank to turn it into a queen, rook, bishop, or knight.',
        explanation: 'When a pawn reaches the far end of the board, it promotes into a new piece, almost always a queen. Creating and escorting a passed pawn to its queening square is the main way endgames are won.',
        relatedDemoId: 'passed_pawn',
        aliases: ['queening square', 'pawn promotion', 'promotion']
    },
    {
        id: 'trapped_piece',
        title: 'Trapped Piece',
        questionLabel: 'a trapped piece',
        summary: 'A piece with no safe square to retreat to once it gets attacked.',
        explanation: 'A trapped piece has run out of safe escape squares, usually because it wandered too deep into enemy territory or got hemmed in by pawns. Always check a piece\'s exit route before grabbing a side pawn.',
        relatedDemoId: null,
        aliases: ['trapped piece', 'trapped pieces']
    },
    {
        id: 'minor_piece',
        title: 'Minor Piece',
        questionLabel: 'a minor piece',
        summary: 'A bishop or a knight, each generally worth around three pawns.',
        explanation: 'A minor piece is a bishop or a knight. Opening play focuses on bringing your minor pieces off the back rank first so they control the center and clear the way to castle.',
        relatedDemoId: 'development',
        aliases: ['minor pieces', 'minor piece']
    },
    {
        id: 'heavy_piece',
        title: 'Major / Heavy Piece',
        questionLabel: 'a heavy piece',
        summary: 'A rook or a queen, the most powerful pieces for controlling open files, ranks, and mating attacks.',
        explanation: 'Heavy pieces (also called major pieces) are rooks and queens. They thrive on open files and clear lines, usually entering the fight after minor pieces and pawns have opened the board.',
        relatedDemoId: 'open_file',
        aliases: ['heavy pieces', 'heavy piece', 'major pieces', 'major piece']
    },
    {
        id: 'piece_mobility',
        title: 'Piece Mobility / Cramped',
        questionLabel: 'piece mobility',
        summary: 'How many useful squares your pieces can reach compared with a cramped side stuck behind its own pawns.',
        explanation: 'Piece mobility measures how freely your pieces can move to active squares. A cramped side has little space and pieces stepping on each other, which usually calls for a pawn break or trading a pair of minor pieces.',
        relatedDemoId: 'space_advantage',
        aliases: ['piece mobility', 'mobility', 'cramped']
    },
    {
        id: 'active_rook',
        title: 'Active Rook',
        questionLabel: 'an active rook',
        summary: 'A rook placed on an open file, half-open file, or the 7th rank where it pressures enemy pawns and cuts off the king.',
        explanation: 'An active rook controls open lines, attacks enemy pawns, or invades the 7th rank. Doubled rooks on the same open file multiply that pressure dramatically.',
        relatedDemoId: 'open_file',
        aliases: ['active rook', 'doubled rooks']
    },
    {
        id: 'castling_rights',
        title: 'Castling Rights',
        questionLabel: 'castling rights',
        summary: 'The right to castle kingside or queenside, lost as soon as your king or that side\'s rook moves.',
        explanation: 'Castling rights let you tuck your king to safety and activate a rook in one turn. Moving the king or rook early forfeits that right permanently, so avoid losing it without a concrete reason.',
        relatedDemoId: 'luft',
        aliases: ['castling rights', 'castle early', 'castling']
    },
    {
        id: 'king_zone',
        title: 'King Zone',
        questionLabel: 'the king zone',
        summary: 'The squares directly surrounding a king where attacking pieces aim when building a mating attack.',
        explanation: 'The king zone covers the king\'s square and the neighboring squares around it. When more attackers than defenders point into the king zone, tactical sacrifices and mating nets become much more likely.',
        relatedDemoId: 'mating_net',
        aliases: ['king zone', 'king hunt']
    },
    {
        id: 'consolidation',
        title: 'Consolidation',
        questionLabel: 'consolidation',
        summary: 'Stabilizing your king and loose pieces after winning material or weathering an attack before pushing forward again.',
        explanation: 'Consolidation means neutralizing your opponent\'s last threats, protecting loose targets, and calming the board down once you hold an advantage. Stopping counterplay first makes converting the win much simpler.',
        relatedDemoId: 'simplify',
        aliases: ['consolidation', 'consolidate', 'stabilize']
    },
    {
        id: 'bind_clamp',
        title: 'Bind / Clamp',
        questionLabel: 'a bind',
        summary: 'Fixing enemy pawns and blocking liberating pawn breaks so your opponent stays squeezed without counterplay.',
        explanation: 'A bind (or clamp) restrains the opponent\'s pieces by controlling the pawn breaks they need to get free. Keeping a calm grip denies them active chances while you improve your own pieces step by step.',
        relatedDemoId: 'prophylaxis',
        aliases: ['restraint', 'restrain', 'clamp', 'bind']
    },
    {
        id: 'counterattack',
        title: 'Counterattack',
        questionLabel: 'a counterattack',
        summary: 'Answering an enemy threat by launching an equally strong or bigger threat of your own.',
        explanation: 'A counterattack meets aggression with an active threat rather than passive defense. Always check whether hitting a bigger target or giving check works better than simply retreating.',
        relatedDemoId: 'counterplay',
        aliases: ['counter-attack', 'counterattack', 'counterstrike']
    },
    {
        id: 'tall_pawn',
        title: 'Tall Pawn',
        questionLabel: 'a tall pawn',
        summary: 'A bishop hemmed in behind its own fixed pawns on the same color squares, leaving it with very little scope.',
        explanation: 'Players call a badly blocked bishop a tall pawn because it mostly guards pawns that barely need help instead of fighting across open diagonals. Free it with a pawn push or trade it off for a more useful piece.',
        relatedDemoId: 'bad_bishop',
        aliases: ['tall pawn']
    },
    {
        id: 'the_exchange',
        title: 'The Exchange',
        questionLabel: 'the exchange',
        summary: 'The material difference between a rook and a minor piece (bishop or knight), roughly two pawns.',
        explanation: 'Being up the exchange means you have a rook against an opponent\'s bishop or knight; being down the exchange means the reverse. Open files favor the rook, while closed boards with strong outposts help the minor piece fight back.',
        relatedDemoId: 'open_file',
        aliases: ['down the exchange', 'up the exchange', 'exchange down', 'exchange up', 'the exchange']
    },
    {
        id: 'overextended',
        title: 'Overextended',
        questionLabel: 'being overextended',
        summary: 'Pushing pawns too far forward without piece backup, leaving weak squares and targets behind them.',
        explanation: 'A position is overextended when pawns advance faster than the pieces can support them. Those stretched pawns become easier to undermine and leave holes your opponent can occupy.',
        relatedDemoId: 'undermining',
        aliases: ['overextension', 'overextended']
    },
    {
        id: 'only_move',
        title: 'Only Move / Forced Move',
        questionLabel: 'an only move',
        summary: 'A reply you are practically forced to play because every other legal move drops heavy material or allows mate.',
        explanation: 'An only move is the lone legal option that holds the position together when facing check or a severe threat. Spotting when your opponent has only one sensible reply lets you calculate several moves deeper quickly.',
        relatedDemoId: 'forcing_tactic',
        aliases: ['check evasion', 'forced move', 'only move']
    },
    {
        id: 'threefold_repetition',
        title: 'Threefold Repetition',
        questionLabel: 'threefold repetition',
        summary: 'A draw rule triggered when the exact same position occurs three times with the same side to move.',
        explanation: 'If the same board position (including castling and en passant rights and side to move) appears three times, either player can claim a draw. It is a common way for the defending side to save half a point when facing an attack.',
        relatedDemoId: 'perpetual_check',
        aliases: ['threefold repetition', 'draw by repetition']
    },
    {
        id: 'candidate_moves',
        title: 'Candidate Moves',
        questionLabel: 'candidate moves',
        summary: 'A short list of the two or three most sensible moves to compare before calculating deep lines.',
        explanation: 'Listing candidate moves keeps your thinking organized instead of jumping randomly around the board. Pick checks, captures, threats, and one quiet improving option, then compare their consequences side by side.',
        relatedDemoId: null,
        aliases: ['candidate moves', 'candidate move']
    },
    {
        id: 'gambit',
        title: 'Gambit',
        questionLabel: 'a gambit',
        summary: 'Offering a pawn (or occasionally a piece) in the opening to gain faster development, open lines, or center control.',
        explanation: 'A gambit trades early material for speed and attacking chances. Against a gambit, you do not always have to hang onto the extra pawn at any cost; returning it to finish development and castle often works better.',
        relatedDemoId: 'tempo',
        aliases: ['gambits', 'gambit']
    },
    {
        id: 'greek_gift',
        title: 'Greek Gift Sacrifice',
        questionLabel: 'the Greek Gift sacrifice',
        summary: 'A classic bishop sacrifice on h7 (or h2) to drag the castled king out before the knight and queen join the attack.',
        explanation: 'The Greek Gift sacrifice usually lands with Bxh7+ against a kingside-castled king that lacks a knight defender on f6. If the king accepts, Ng5+ and Qh5 follow up fast toward the exposed king.',
        relatedDemoId: 'sacrifice',
        aliases: ['greek gift sacrifice', 'greek gift']
    },
    {
        id: 'pawn_breakthrough',
        title: 'Pawn Breakthrough',
        questionLabel: 'a pawn breakthrough',
        summary: 'Sacrificing one or two pawns in an endgame so a remaining pawn races free to queen before the enemy king can catch it.',
        explanation: 'A pawn breakthrough trades material for unstoppable speed, usually when facing locked pawns on the edge of the board. Once the blocking pawns are deflected, the last pawn sprints straight to the promotion rank.',
        relatedDemoId: 'passed_pawn',
        aliases: ['pawn breakthrough', 'breakthrough']
    },
    {
        id: 'worst_piece',
        title: 'Worst-Placed Piece',
        questionLabel: 'your worst-placed piece',
        summary: 'The piece currently doing the least useful work on the board, often the best candidate to improve on a quiet turn.',
        explanation: 'When no immediate tactic stands out, find the piece stuck on its starting square, blocked by pawns, or far from the action and aim it toward a better post. Small upgrades steadily tip the balance.',
        relatedDemoId: 'reroute',
        aliases: ['worst-placed piece', 'worst piece', 'bad piece']
    },
    {
        id: 'static_dynamic',
        title: 'Static vs Dynamic Advantage',
        questionLabel: 'static and dynamic advantages',
        summary: 'Static edges last long term (like pawn structure or extra material); dynamic edges rely on speed and active pieces right now.',
        explanation: 'A static advantage stays useful even after trades, such as a healthier pawn structure or a strong bishop pair. A dynamic advantage like a lead in development or an attack must be used actively before the opponent catches up.',
        relatedDemoId: null,
        aliases: ['dynamic advantage', 'static advantage']
    },
    {
        id: 'fixed_pawn',
        title: 'Fixed Pawn',
        questionLabel: 'a fixed pawn',
        summary: 'An enemy pawn stopped in place by a blockader or opposing pawn, turning it into a stationary target.',
        explanation: 'A fixed pawn cannot advance to trade itself off or escape pressure. Once a weakness is held in place, your rooks and minor pieces can line up against it at leisure.',
        relatedDemoId: 'blockade',
        aliases: ['fixed pawns', 'fixed pawn']
    },
    {
        id: 'triangulation',
        title: 'Triangulation',
        questionLabel: 'triangulation',
        summary: 'Taking a three-move triangle path with the king to pass the move back to the opponent and reach the same position with them to move.',
        explanation: 'Triangulation is a pawn-endgame technique used to lose a single tempo deliberately. Returning to the exact same square with the opponent now forced to move turns a standoff into winning zugzwang.',
        relatedDemoId: 'zugzwang',
        aliases: ['triangulation']
    },
    {
        id: 'shouldering',
        title: 'Shouldering',
        questionLabel: 'shouldering',
        summary: 'Using your own king to physically block the enemy king from stepping toward a pawn race or critical square.',
        explanation: 'Shouldering cuts off the enemy king by placing your king between it and the pawn or square it wants to reach. It is a common endgame trick that forces the opposing king onto a longer detour.',
        relatedDemoId: 'opposition',
        aliases: ['shouldering']
    },
    {
        id: 'desperado',
        title: 'Desperado',
        questionLabel: 'a desperado',
        summary: 'A doomed piece that captures as much material as possible before being taken off the board.',
        explanation: 'A desperado tactic happens when a piece is already lost or trapped, so instead of sitting still it takes an enemy pawn or piece first to minimize the loss or turn a trade in your favor.',
        relatedDemoId: 'sacrifice',
        aliases: ['desperado']
    }
]);

const GLOSSARY_MAP = new Map(CHESS_GLOSSARY.map(item => [item.id, item]));
const CONCEPT_IDS = new Set(CONCEPT_DEMOS.map(d => d.id));

function escapeRx(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GLOSSARY_ALIAS_INDEX = CHESS_GLOSSARY
    .flatMap(item => item.aliases.map(alias => ({
        id: item.id,
        alias,
        len: alias.length,
        rx: new RegExp(`(?<![A-Za-z0-9-])${escapeRx(alias)}(?![A-Za-z0-9-])`, 'i')
    })))
    .sort((a, b) => b.len - a.len);

export function getGlossaryTerm(termId) {
    return GLOSSARY_MAP.get(termId) || null;
}

/**
 * Unified clickable-term finder combining interactive Concept Lessons (priority)
 * and plain-English Chess Glossary terms. Never overlaps spans and links each term once.
 */
export function findExplainableTerms(text, { excludeId = '', maxLinks = 4 } = {}) {
    const raw = String(text || '');
    if(!raw) return [];

    // 1. Interactive Concept Lessons take first priority.
    const lessonHits = findConceptMentions(raw, { excludeId, maxLinks }).map(h => ({
        start: h.start,
        end: h.end,
        text: h.text,
        kind: 'lesson',
        id: h.demoId,
        demoId: h.demoId,
        title: h.title,
        summary: h.summary
    }));

    if(lessonHits.length >= maxLinks) return lessonHits;

    const hits = [...lessonHits];
    const usedIds = new Set([excludeId, ...lessonHits.map(h => h.id)].filter(Boolean));
    const overlaps = (start, end) => hits.some(h => start < h.end && end > h.start);

    // 2. Fill remaining slots with non-overlapping glossary terms (longest alias first).
    for(const entry of GLOSSARY_ALIAS_INDEX) {
        if(usedIds.has(entry.id)) continue;
        entry.rx.lastIndex = 0;
        const m = entry.rx.exec(raw);
        if(!m) continue;
        const start = m.index;
        const end = start + m[0].length;
        if(overlaps(start, end)) continue;
        const term = GLOSSARY_MAP.get(entry.id);
        if(!term) continue;
        usedIds.add(entry.id);
        hits.push({
            start,
            end,
            text: m[0],
            kind: 'glossary',
            id: term.id,
            title: term.title,
            questionLabel: term.questionLabel,
            summary: term.summary,
            explanation: term.explanation,
            relatedDemoId: term.relatedDemoId && CONCEPT_IDS.has(term.relatedDemoId) ? term.relatedDemoId : null
        });
        if(hits.length >= maxLinks) break;
    }

    return hits.sort((a, b) => a.start - b.start);
}
