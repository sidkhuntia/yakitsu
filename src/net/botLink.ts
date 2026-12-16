import type { MatchLink } from './link'
import type { PeerMsg } from './protocol'
import { mulberry32, randInt, type Rng } from '../systems/rng'
import { sendsForWord } from '../systems/versus/sendRules'

export interface BotOptions {
	/** Typing speed of the bot. */
	wpm: number
	lives: number
	/** Words the bot draws from, upper case. */
	words: readonly string[]
	seed: number
	/** Chance a word is typed with no mistake. */
	flawlessChance?: number
	/**
	 * Chance a monster you send gets through and costs the bot a life.
	 * Keeps practice winnable: send enough clean words and the bot falls.
	 */
	leakChance?: number
}

/**
 * A practice opponent: types, sends, and loses lives like a person would.
 *
 * Deterministic given its seed, and driven only by `update`, so it is unit
 * testable and behaves the same on any frame rate.
 */
export class BotLink implements MatchLink {
	private readonly rng: Rng
	private peer: (m: PeerMsg) => void = () => {}
	private over: (youWon: boolean, reason: 'dead' | 'forfeit') => void =
		() => {}

	private lives: number
	private word = ''
	private caret = 0
	private msUntilKey = 0
	private flawless = true
	private chain = 0
	private done = false

	constructor(private readonly opts: BotOptions) {
		this.rng = mulberry32(opts.seed)
		this.lives = opts.lives
		this.nextWord()
	}

	onPeer(cb: (m: PeerMsg) => void): void {
		this.peer = cb
	}

	onOver(cb: (youWon: boolean, reason: 'dead' | 'forfeit') => void): void {
		this.over = cb
	}

	/** The player sent something: it may get through and cost a life. */
	send(m: PeerMsg): void {
		if (this.done || m.t !== 'send') return
		if (this.rng() < (this.opts.leakChance ?? 0.4)) {
			this.lives--
			this.peer({ t: 'life', lives: this.lives })
			if (this.lives <= 0) {
				this.done = true
				this.over(true, 'dead')
			}
		}
	}

	/** The player lost. Nothing to tell a bot. */
	reportDead(): void {
		this.done = true
	}

	close(): void {
		this.done = true
	}

	update(dtMs: number): void {
		if (this.done) return
		this.msUntilKey -= dtMs
		while (this.msUntilKey <= 0 && !this.done) {
			this.msUntilKey += this.keyIntervalMs()
			this.press()
		}
	}

	private keyIntervalMs(): number {
		// 5 characters per word, with a little human wobble.
		const base = 60000 / (this.opts.wpm * 5)
		return base * (0.7 + this.rng() * 0.6)
	}

	private press(): void {
		if (
			this.caret === 0 &&
			this.rng() > (this.opts.flawlessChance ?? 0.8)
		) {
			this.flawless = false
		}
		this.caret++
		this.peer({
			t: 'typing',
			word: this.word,
			caret: this.caret,
			lane: randInt(this.rng, 4),
		})
		if (this.caret < this.word.length) return

		this.chain = this.flawless ? this.chain + 1 : 0
		for (const kind of sendsForWord({
			length: this.word.length,
			flawless: this.flawless,
			chain: this.chain,
		})) {
			this.peer({ t: 'send', kind })
		}
		this.nextWord()
	}

	private nextWord(): void {
		const { words } = this.opts
		this.word = words[randInt(this.rng, words.length)] ?? 'YAKITSU'
		this.caret = 0
		this.flawless = true
	}
}
