import { WordBank } from '../wordBank'
import { deriveSeed, mulberry32, shuffled } from '../rng'
import {
	VERSUS,
	budgetMsFor,
	levelForWords,
	speedForBudget,
	typingMsFor,
	type DifficultyProfile,
} from '../tuning'

export interface SpawnSpec {
	word: string
	lane: number
	/** px per second. */
	speed: number
	/** Match-clock time this monster appears. */
	atMs: number
}

type Thesaurus = Record<string, string[]>

/**
 * The shared wave: a pure function of the seed.
 *
 * Nothing here reads player state, so two clients given the same seed see the
 * same words, lanes and timings no matter how differently they play. That is
 * what makes "same deal for both" true without sending the wave over the wire.
 */
export class WaveSpawner {
	private readonly bank: WordBank
	private readonly laneRng: () => number
	private spawned = 0
	private nextAtMs: number = VERSUS.firstSpawnMs
	private laneBag: number[] = []

	constructor(
		seed: number,
		thesaurus: Thesaurus | undefined,
		private readonly difficulty: DifficultyProfile,
		private readonly assistLevel = 1,
	) {
		this.bank = new WordBank(thesaurus, mulberry32(deriveSeed(seed, 1)))
		this.laneRng = mulberry32(deriveSeed(seed, 2))
	}

	/** Words dealt so far; also what the level is derived from. */
	get count(): number {
		return this.spawned
	}

	get level(): number {
		return levelForWords(this.spawned)
	}

	/** When the next monster is due. */
	get nextAt(): number {
		return this.nextAtMs
	}

	take(): SpawnSpec {
		const word = this.bank.pick(this.spawned)
		const level = this.level
		const budget = budgetMsFor(word.length, level, this.difficulty)
		const speed =
			speedForBudget(budget * VERSUS.queueSlack) * this.assistLevel

		const spec: SpawnSpec = {
			word,
			lane: this.nextLane(),
			speed,
			atMs: this.nextAtMs,
		}

		const gap =
			(typingMsFor(word.length, level, this.difficulty) +
				VERSUS.lockOverheadMs) *
			VERSUS.pressure
		this.nextAtMs += gap
		this.spawned++
		return spec
	}

	/** A shuffled bag, so a lane never repeats until all have been used. */
	private nextLane(): number {
		if (this.laneBag.length === 0) {
			const lanes = Array.from({ length: VERSUS.lanes }, (_, i) => i)
			this.laneBag = shuffled(this.laneRng, lanes)
		}
		return this.laneBag.pop() as number
	}
}
