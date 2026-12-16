import { WordBank } from '../wordBank'
import { deriveSeed, mulberry32, shuffled } from '../rng'
import {
	VERSUS,
	endlessLevel,
	TUNING,
	budgetMsFor,
	levelForWords,
	speedForBudget,
	typingMsFor,
	type DifficultyProfile,
} from '../tuning'

/** Gap between monsters inside an endless cluster. */
const CLUSTER_SPACING_MS = 450

export interface SpawnSpec {
	word: string
	lane: number
	/** px per second. */
	speed: number
	/** Match-clock time this monster appears. */
	atMs: number
}

type Thesaurus = Record<string, string[]>

/** Endless: the match clock sets how fast words arrive and monsters walk. */
export interface Pace {
	/** Milliseconds per character the wave demands at a match time. */
	msPerChar(atMs: number): number
	/** Crossing time as a multiple of the word's fair budget. */
	slack(atMs: number): number
}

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
	private readonly clusterRng: () => number
	/** Endless: monsters left in the current cluster, and the time they owe. */
	private clusterLeft = 0
	private clusterDebtMs = 0

	constructor(
		seed: number,
		thesaurus: Thesaurus | undefined,
		private readonly difficulty: DifficultyProfile,
		private readonly assistLevel = 1,
		private readonly pace?: Pace,
	) {
		this.bank = new WordBank(thesaurus, mulberry32(deriveSeed(seed, 1)))
		this.laneRng = mulberry32(deriveSeed(seed, 2))
		this.clusterRng = mulberry32(deriveSeed(seed, 3))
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

	take(personality?: import('./personalities').Personality): SpawnSpec {
		const word = this.pace
			? this.bank.pick(
					(endlessLevel(this.nextAtMs) - 1) * TUNING.wordsPerLevel,
					this.difficulty.id,
					personality,
				)
			: this.bank.pick(this.spawned)
		// With a pace curve the clock sets the speed and the level decay is off;
		// otherwise the speed tightens with words dealt.
		const profile = this.pace
			? {
					...this.difficulty,
					msPerChar: this.pace.msPerChar(this.nextAtMs),
				}
			: this.difficulty
		const level = this.pace ? 1 : this.level
		const budget = budgetMsFor(word.length, level, profile)
		const slack = this.pace?.slack(this.nextAtMs) ?? VERSUS.queueSlack
		const speed = speedForBudget(budget * slack) * this.assistLevel

		const spec: SpawnSpec = {
			word,
			lane: this.nextLane(),
			speed,
			atMs: this.nextAtMs,
		}

		const gap =
			(typingMsFor(word.length, level, profile) + VERSUS.lockOverheadMs) *
			VERSUS.pressure
		this.nextAtMs += this.pace ? this.clustered(gap) : gap
		this.spawned++
		return spec
	}

	/**
	 * Endless arrives in clusters of one to three: the members come close
	 * together and the time they would have been spaced by is paid after the
	 * last one. Throughput is unchanged; the rhythm is waves and breathers.
	 */
	private clustered(gap: number): number {
		if (this.clusterLeft === 0) {
			const r = this.clusterRng()
			this.clusterLeft = r < 0.4 ? 1 : r < 0.8 ? 2 : 3
			this.clusterDebtMs = 0
		}
		this.clusterLeft--
		if (this.clusterLeft > 0) {
			this.clusterDebtMs += gap - CLUSTER_SPACING_MS
			return CLUSTER_SPACING_MS
		}
		return gap + this.clusterDebtMs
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
