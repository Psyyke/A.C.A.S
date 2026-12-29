import Maia from './maia.js';
import { parseGo, parsePosition } from './utils.js';
import { Chess } from '../libraries/chessjs/chess.js';
import { maiaValueToCp, scoreMaiaCandidates } from '../maiaEvaluation.js';

class MaiaEngine {
  constructor(options = {}) {
		this.ready = false;
		this.options = {
			eloSelf: 1500,
			eloOppo: 1500,
			multipv: 1
		};

		this.currentFen = 'startpos';
		this.currentHistory = [new Chess().fen()];
		this.invalidPosition = false;
		this.listen = options.onMessage || ((msg) => console.log(msg));

		this.maia = new Maia({
			model: options.model || new URL('./model/maia3_simplified.onnx', import.meta.url).href,
			modelVersion: options.modelVersion || '3',
			modelId: options.modelId,
			provider: options.provider,

			setStatus: (status) => {
				this.status = status;
				if(status === 'ready') {
					this.ready = true;
				}
				if(options.onStatus) options.onStatus(status);
			},

			setProgress: (progress) => {
				this.progress = progress;
				if(options.onProgress) options.onProgress(progress);
			},

			setError: (error) => {
				this.error = error;
				if(options.onError) options.onError(error);
			}
		});
	}

	async uci(line) {
		const tokens = line.trim().split(/\s+/);
		const cmd = tokens[0];

		switch(cmd) {
			case 'uci':
				this.listen('id name Maia 3');
				this.listen('id author CSSLab (+ A.C.A.S Developers)');
				this.listen('uciok');
				break;

			case 'isready':
				if(!this.ready) await this.init();
				this.listen('readyok');
				break;

			case 'ucinewgame':
				this.currentFen = 'startpos';
				this.currentHistory = [new Chess().fen()];
				this.invalidPosition = false;
				break;

			case 'setoption':
				if(line.includes('UCI_Elo')) {
					const val = parseInt(line.split('value')[1]);
					if(!isNaN(val)) this.options.eloSelf = val;
				}

                if(line.includes('Enemy_Elo')) {
					const val = parseInt(line.split('value')[1]);
					if(!isNaN(val)) this.options.eloOppo = val;
				}

				if(line.includes('MultiPV')) {
					const val = parseInt(line.split('value')[1]);
					if(!isNaN(val)) this.options.multipv = val;
				}

				if(line.includes('ACAS_LearningMode')) {
					this.options.learningMode = line.split('value')[1]?.trim() === 'true';
				}
                
				break;

			case 'position': {
				try {
					const position = parsePosition(line);
					this.currentFen = position.fen;
					this.currentHistory = position.history;
					this.invalidPosition = false;
				} catch(err) {
					// Transient DOM frames must not wedge the worker
					console.warn('[Maia 3] Skipping transient invalid position:', err?.message || err);
					this.invalidPosition = true;
				}
				break;
			}

			case 'go': {
				if(!this.ready) await this.init();
				if(this.invalidPosition) {
					this.listen('bestmove (none)');
					break;
				}

				const { nodes, history, searchMoves } = parseGo(line);

				const fen = this.currentFen === 'startpos'
					? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
					: this.currentFen;

                const options = { ...this.options };
                const positionHistory = [...this.currentHistory];
                const isPlayerBlack = fen.split(' ')[1] === 'b';
				let result;
				try {
					result = await this.evaluate(fen, options.eloSelf, options.eloOppo, positionHistory);
				} catch(err) {
					if(err?.message?.includes('Invalid Maia 3 FEN') || err?.message?.includes('Maia 3 history')) {
						console.warn('[Maia 3] Skipping invalid FEN during go:', err.message);
						this.listen('bestmove (none)');
						break;
					}
					throw err;
				}

				let moves = Object.keys(result.policy);

				if(searchMoves) {
					const set = new Set(searchMoves);
					moves = moves.filter(m => set.has(m));
				}

				if(moves.length === 0) {
					this.listen('bestmove (none)');
					break;
				}

                // Maia 3's public value is White-relative; UCI scores are mover-relative.
                const cp = maiaValueToCp(isPlayerBlack ? 1 - result.value : result.value);
                let candidateScores = null;
                if(options.learningMode) {
                    try {
                        const policy = Object.fromEntries(moves.map(move => [move, result.policy[move]]));
                        candidateScores = await scoreMaiaCandidates(fen, policy, options.multipv, async nextFen => {
                            const reply = await this.evaluate(nextFen, options.eloOppo, options.eloSelf,
                                [nextFen, ...positionHistory].slice(0, 8));
                            return nextFen.split(' ')[1] === 'b' ? 1 - reply.value : reply.value;
                        }, Chess);
                    } catch(error) {
                        console.warn('[Maia 3] Candidate evaluation unavailable:', error);
                    }
                }

				for(let i = 0; i < Math.min(20, Math.max(1, Number(options.multipv) || 1), moves.length); i++) {
					const move = moves[i];
					const moveProb = (result.policy[move] * 100).toFixed(2);
                    const candidate = candidateScores?.get(move);
                    const score = candidate?.mate != null ? `mate ${candidate.mate}` : `cp ${candidate?.cp ?? cp}`;
                    const positionScore = candidate && cp !== null ? ` rootcp ${cp}` : '';
                    if(!candidate && cp === null) continue;
                    
					this.listen(
						`info depth 1 seldepth 1 multipv ${i + 1} score ${score}${positionScore} pv ${move} prob ${moveProb}`
					);
				}

				this.listen(`bestmove ${moves[0]}`);
				break;
			}

			case 'd':
				this.listen(`Current FEN: ${this.currentFen}`);
				break;
		}
	}

	async init() {
		if(!this.ready) {
			await this.download();
		}
	}

	async download() {
		return this.maia.downloadModel();
	}

	async evaluate(fen, eloSelf = 1500, eloOpp = 1500, history) {
		if(!this.ready) {
			await this.download();
		}
		return await this.maia.evaluateMaia3(fen, eloSelf, eloOpp,
			history ?? (fen === this.currentFen ? this.currentHistory : [fen]));
	}

	async bestMove(fen, eloSelf = 1500, eloOpp = 1500, history) {
		const result = await this.evaluate(fen, eloSelf, eloOpp, history);
		return Object.keys(result.policy)[0];
	}

	async evaluateBatch(fens, eloSelfs, eloOpps, histories) {
		if(!this.ready) {
			await this.download();
		}
		return await this.maia.batchEvaluateMaia3(fens, eloSelfs, eloOpps, histories);
	}

	getStatus() {
		return {
			ready: this.ready,
			status: this.status,
			progress: this.progress,
			error: this.error
		};
	}

	async getStorageInfo() {
		return await this.maia.getStorageInfo();
	}

	async clearStorage() {
		return await this.maia.clearStorage();
	}

	dispose(reason) {
		this.ready = false;
		this.maia.dispose(reason);
	}
}

export default MaiaEngine;