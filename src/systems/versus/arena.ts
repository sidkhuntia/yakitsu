import {
	personalityFor,
	personalitySpeed,
	type Personality,
} from './personalities'
import { TypingEngine } from '../typingEngine'
import { RunState } from '../runState'
import { WordBank } from '../wordBank'
import { deriveSeed, mulberry32, shuffled } from '../rng'
import {
	TUNING,
	VERSUS,
	budgetMsFor,
	speedForBudget,
	tierForWordsCompleted,
	endlessLevel,
	type DifficultyProfile,
} from '../tuning'
import { WaveSpawner, type Pace } from './spawner'
import { sendsForWord, type SendKind } from './sendRules'

export type EnemyKind = 'normal' | SendKind
export type Origin = 'wave' | 'sent'

export interface Enemy {
	id: number
	lane: number
	word: string
	kind: EnemyKind
	origin: Origin
	/** Pixels advanced from spawn. Reaching `travelDistance` is a hit. */
	travel: number
	/** px per second. */
	speed: number
	/** Extra words still needed after the current one. */
	shield: number
	/** Knockback banked on this enemy, capped by `maxKnockbackPx`. */
	shoved: number
	/** Wrong keystrokes made against the current word, corrected or not. */
	mistakes: number
	personality?: Personality
	spawnedAtMs?: number
	reactionAtMs?: number
	immuneUntilMs?: number
	spikeUntilMs: number
}

interface InboundItem {
	kind: SendKind
	landsAtMs: number
}

export type ArenaEvent =
	| { type: 'spawn'; enemy: Enemy }
	| { type: 'lock'; id: number }
	| { type: 'unlock' }
	| { type: 'key'; id: number; correct: boolean; caret: number }
	| { type: 'shieldBreak'; id: number; word: string }
	| {
			type: 'word'
			id: number
			word: string
			flawless: boolean
			earned: number
			killed: boolean
	  }
	| { type: 'send'; kind: SendKind }
	| { type: 'offset'; kind: SendKind }
	| { type: 'inbound'; kind: SendKind; landsAtMs: number }
	| { type: 'hit'; id: number; lives: number }
	| { type: 'dead' }

export interface ArenaOptions {
	/** Match seed, identical for both players. */
	seed: number
	/** Distinguishes this player's private streams (sent-monster words). */
	playerIndex: number
	difficulty: DifficultyProfile
	assistLevel?: number
	thesaurus: Record<string, string[]> | undefined
	/** Endless: speed set by the clock instead of by words dealt. */
	pace?: Pace
}

/** The sent-monster id space, so it can never collide with a wave id. */
const SENT_ID_BASE = 1_000_000

/**
 * One player's board.
 *
 * Phaser-free: the scene feeds it keystrokes and time and renders whatever it
 * reports back. All randomness comes from seeded streams, so the wave is the
 * same for both players and a match is replayable.
 */
export class Arena {
	readonly state: RunState
	readonly enemies: Enemy[] = []
	readonly inbound: InboundItem[] = []

	private readonly spawner: WaveSpawner
	private readonly sentBank: WordBank
	private readonly sentRng: () => number
	private readonly assist: number

	private now = 0
	private over = false
	private wave = 0
	private lastPersonalityLevel = 0
	private readonly personalityRng: () => number
	private sent = 0
	private flawlessChain = 0

	private target: Enemy | null = null
	private engine: TypingEngine | null = null

	constructor(private readonly opts: ArenaOptions) {
		this.personalityRng = mulberry32(deriveSeed(opts.seed, 4))
		this.assist = opts.assistLevel ?? 1
		this.state = new RunState(
			opts.difficulty,
			0,
			this.assist,
			Boolean(opts.pace),
		)
		this.spawner = new WaveSpawner(
			opts.seed,
			opts.thesaurus,
			opts.difficulty,
			this.assist,
			opts.pace,
		)
		const sentSeed = deriveSeed(opts.seed, 100 + opts.playerIndex)
		this.sentRng = mulberry32(sentSeed)
		this.sentBank = new WordBank(opts.thesaurus, this.sentRng)
	}

	get clockMs(): number {
		return this.now
	}

	get isOver(): boolean {
		return this.over
	}

	get lives(): number {
		return this.state.lives
	}

	/** The enemy the player is mid-word on, if any. */
	get locked(): Enemy | null {
		return this.target
	}

	get caret(): number {
		return this.engine?.getCaret() ?? 0
	}

	get charStates(): readonly ('pending' | 'correct' | 'wrong')[] {
		return this.engine?.getStates() ?? []
	}

	get flawlessStreak(): number {
		return this.flawlessChain
	}

	// ------------------------------------------------------------------ time

	update(dtMs: number): ArenaEvent[] {
		if (this.over) return []
		const events: ArenaEvent[] = []
		this.now += dtMs
		this.state.tick(this.now)

		while (this.spawner.nextAt <= this.now) {
			const level = endlessLevel(this.spawner.nextAt)
			const debut = level > this.lastPersonalityLevel
			this.lastPersonalityLevel = level
			const personality = this.opts.pace
				? personalityFor(level, debut, this.personalityRng)
				: undefined
			const spec = this.spawner.take(personality)
			events.push(
				this.addEnemy({
					lane: spec.lane,
					word: spec.word,
					kind: 'normal',
					origin: 'wave',
					speed: spec.speed,
					shield: 0,
					personality,
					spawnedAtMs: spec.atMs,
				}),
			)
		}

		for (let i = this.inbound.length - 1; i >= 0; i--) {
			const item = this.inbound[i]
			if (item.landsAtMs > this.now) continue
			this.inbound.splice(i, 1)
			events.push(this.landSent(item.kind))
		}

		for (const e of this.enemies.slice()) {
			const spiking = this.now < e.spikeUntilMs
			const mul = spiking
				? TUNING.mistakeSpeedSpike *
					(e.personality === 'kappa' ? 1.3 : 1)
				: 1
			const personalityMul = e.personality
				? personalitySpeed(
						e.personality,
						this.now - (e.spawnedAtMs ?? this.now),
					)
				: 1
			e.travel += (e.speed * mul * personalityMul * dtMs) / 1000
			if (e.travel >= TUNING.travelDistance) {
				events.push(...this.hitPlayer(e))
				if (this.over) break
			}
		}
		return events
	}

	// ----------------------------------------------------------------- input

	type(char: string): ArenaEvent[] {
		if (this.over || char.length !== 1) return []
		const ch = char.toUpperCase()
		const events: ArenaEvent[] = []

		if (!this.target) {
			const pick = this.closest(ch)
			if (!pick) {
				// A key that matches no word is a mistake, but there is no
				// monster to surge, so it only dents accuracy.
				this.state.recordKeystroke(false, this.now)
				return [{ type: 'key', id: -1, correct: false, caret: 0 }]
			}
			this.target = pick
			this.engine = new TypingEngine(pick.word)
			events.push({ type: 'lock', id: pick.id })
		}

		const e = this.target
		const engine = this.engine as TypingEngine
		const correct = engine.input(ch)
		this.state.recordKeystroke(correct, this.now)
		events.push({
			type: 'key',
			id: e.id,
			correct,
			caret: engine.getCaret(),
		})

		if (correct) {
			const room = TUNING.maxKnockbackPx - e.shoved
			const immune =
				e.personality === 'kasa' && this.now < (e.immuneUntilMs ?? 0)
			const px = immune
				? 0
				: Math.min(
						TUNING.knockbackPx *
							(e.personality === 'kasa' ? 0.5 : 1),
						Math.max(0, room),
					)
			const back = Math.min(px, e.travel)
			e.travel -= back
			e.shoved += px
		} else {
			e.mistakes++
			if (
				(!e.personality ||
					this.now - (e.reactionAtMs ?? -Infinity) >= 1500) &&
				!(this.opts.pace && this.state.consumeShield())
			) {
				if (e.personality === 'bakeneko')
					e.travel += TUNING.travelDistance * 0.08
				else if (e.personality === 'kasa')
					e.immuneUntilMs = this.now + 800
				else e.spikeUntilMs = this.now + TUNING.mistakeSpikeMs
				e.reactionAtMs = this.now
			}
		}

		if (engine.isComplete()) events.push(...this.finishWord(e))
		return events
	}

	/** Drop the locked monster, so the next key can pick another. */
	backspace(): ArenaEvent[] {
		if (this.over || !this.target) return []
		this.releaseTarget()
		return [{ type: 'unlock' }]
	}

	// --------------------------------------------------------------- sabotage

	/** Another player sent monsters. They sit in the queue before landing. */
	receive(kind: SendKind): ArenaEvent[] {
		if (this.over || this.inbound.length >= VERSUS.maxInbound) return []
		const landsAtMs = this.now + VERSUS.inboundDelayMs
		this.inbound.push({ kind, landsAtMs })
		return [{ type: 'inbound', kind, landsAtMs }]
	}

	// ---------------------------------------------------------------- private

	private closest(ch: string): Enemy | null {
		let best: Enemy | null = null
		for (const e of this.enemies) {
			if (e.word[0] !== ch) continue
			if (!best || e.travel > best.travel) best = e
		}
		return best
	}

	private releaseTarget(): void {
		this.target = null
		this.engine = null
	}

	private addEnemy(
		spec: Pick<
			Enemy,
			| 'lane'
			| 'word'
			| 'kind'
			| 'origin'
			| 'speed'
			| 'shield'
			| 'personality'
			| 'spawnedAtMs'
		>,
	): ArenaEvent {
		const id =
			spec.origin === 'wave' ? this.wave++ : SENT_ID_BASE + this.sent++
		const enemy: Enemy = {
			...spec,
			id,
			travel: 0,
			shoved: 0,
			mistakes: 0,
			spikeUntilMs: 0,
		}
		this.enemies.push(enemy)
		return { type: 'spawn', enemy }
	}

	/** Pace a sent monster like a wave one, at the player's current level. */
	private speedFor(word: string): number {
		const budget = budgetMsFor(
			word.length,
			this.spawner.level,
			this.opts.difficulty,
		)
		return speedForBudget(budget * VERSUS.queueSlack) * this.assist
	}

	private landSent(kind: SendKind): ArenaEvent {
		let word: string
		let shield = 0
		if (kind === 'swarm') {
			word = this.sentBank.pickTier(VERSUS.swarmTier)
		} else if (kind === 'scramble') {
			word = this.scramble(this.sentBank.pickTier(VERSUS.scrambleTier))
		} else {
			word = this.sentBank.pickTier(
				tierForWordsCompleted(this.spawner.count),
			)
			shield = VERSUS.shieldExtraWords
		}
		return this.addEnemy({
			lane: this.laneFor(),
			word,
			kind,
			origin: 'sent',
			speed: this.speedFor(word),
			shield,
		})
	}

	/** Prefer a lane with nothing in it, so sent monsters are easy to read. */
	private laneFor(): number {
		const used = new Set(this.enemies.map((e) => e.lane))
		const all = Array.from({ length: VERSUS.lanes }, (_, i) => i)
		const free = all.filter((l) => !used.has(l))
		const pool = free.length > 0 ? free : all
		return pool[Math.floor(this.sentRng() * pool.length)]
	}

	/** Shuffle letters until the result is actually different. */
	private scramble(word: string): string {
		const letters = word.split('')
		for (let tries = 0; tries < 8; tries++) {
			const next = shuffled(this.sentRng, letters).join('')
			if (next !== word) return next
		}
		return letters.reverse().join('')
	}

	private finishWord(e: Enemy): ArenaEvent[] {
		const events: ArenaEvent[] = []
		const word = e.word
		const flawless = e.mistakes === 0
		const killed = e.shield === 0
		const nearMiss =
			e.travel / TUNING.travelDistance >= 1 - TUNING.nearMissFraction

		// Scoring reads mistakes made, not mistakes still standing: the engine
		// refunds a corrected error, which would make every word flawless.
		const result = this.state.completeWord(
			word.length,
			e.mistakes,
			nearMiss,
			e.shoved,
		)
		this.flawlessChain = flawless ? this.flawlessChain + 1 : 0

		events.push({
			type: 'word',
			id: e.id,
			word,
			flawless,
			earned: result.earned,
			killed,
		})

		for (const kind of sendsForWord({
			length: word.length,
			flawless,
			chain: this.flawlessChain,
		})) {
			// Sends first cancel whatever is queued against you.
			if (this.inbound.length > 0) {
				this.inbound.shift()
				events.push({ type: 'offset', kind })
			} else {
				events.push({ type: 'send', kind })
			}
		}

		if (killed) {
			this.removeEnemy(e)
			this.releaseTarget()
			events.push({ type: 'unlock' })
		} else {
			// Shield absorbed the word: same monster, next word, keep the lock.
			e.shield--
			e.word = this.sentBank.pickTier(
				tierForWordsCompleted(this.spawner.count),
			)
			e.mistakes = 0
			e.shoved = 0
			this.engine = new TypingEngine(e.word)
			events.push({ type: 'shieldBreak', id: e.id, word: e.word })
		}
		return events
	}

	private hitPlayer(e: Enemy): ArenaEvent[] {
		const events: ArenaEvent[] = []
		this.removeEnemy(e)
		if (this.target === e) {
			this.releaseTarget()
			events.push({ type: 'unlock' })
		}
		this.flawlessChain = 0
		const dead = this.state.loseLife()
		events.push({ type: 'hit', id: e.id, lives: this.state.lives })
		if (dead) {
			this.over = true
			events.push({ type: 'dead' })
		}
		return events
	}

	private removeEnemy(e: Enemy): void {
		const i = this.enemies.indexOf(e)
		if (i >= 0) this.enemies.splice(i, 1)
	}
}
