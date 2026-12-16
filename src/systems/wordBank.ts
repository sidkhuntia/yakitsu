import {
	BAND_WORDS,
	VOCABULARY,
	type BandWeights,
	type VocabularyPlan,
	type WordBand,
} from '../data/curatedWords'
import type { Personality } from './versus/personalities'
import { WORD_TIERS, tierForWordsCompleted, type DifficultyId } from './tuning'

type Thesaurus = Record<string, string[]>

declare global {
	interface Window {
		THESAURUS?: Thesaurus
	}
}

/** How many recent words per difficulty are kept out of the draw. */
const RECENT_WINDOW = 14
/**
 * kasa length bias. A word's weight is exp(bias * t) where t runs 0..1 from
 * the shortest to the longest candidate, so the longest is ~6x likelier than
 * the shortest while every candidate stays possible.
 */
const KASA_LENGTH_BIAS = 1.8

/** Weights for the point `wordsCompleted` along a plan's keyframes. */
export function bandWeightsAt(
	plan: VocabularyPlan,
	wordsCompleted: number,
): BandWeights {
	const frames = plan.keyframes
	if (frames.length === 0) return {}
	if (wordsCompleted <= frames[0].at) return { ...frames[0].weights }
	const last = frames[frames.length - 1]
	if (wordsCompleted >= last.at) return { ...last.weights }

	for (let i = 1; i < frames.length; i++) {
		const hi = frames[i]
		if (wordsCompleted > hi.at) continue
		const lo = frames[i - 1]
		const t = (wordsCompleted - lo.at) / (hi.at - lo.at)
		const out: BandWeights = {}
		const bands = new Set([
			...Object.keys(lo.weights),
			...Object.keys(hi.weights),
		]) as Set<WordBand>
		for (const band of bands) {
			const a = lo.weights[band] ?? 0
			const b = hi.weights[band] ?? 0
			out[band] = a + (b - a) * t
		}
		return out
	}
	return { ...last.weights }
}

/**
 * Word selection.
 *
 * Two things matter for feel: the word must be *typeable* (never absurdly long
 * for the difficulty we promise) and it must not repeat back-to-back, which
 * feels broken when it happens.
 *
 * With a difficulty, words come from the curated vocabulary in
 * `data/curatedWords`. Without one, the legacy length-tier thesaurus is used.
 */
export class WordBank {
	private readonly pools: string[][]
	/** Last few words drawn, per tier, to avoid immediate repeats. */
	private readonly recent: string[][] = []
	/** Curated pools per difficulty, per band: upper-cased, bounded, deduped. */
	private readonly curated = {} as Record<
		DifficultyId,
		Map<WordBand, string[]>
	>
	/** Recent curated draws per difficulty, newest first. */
	private readonly history = {} as Record<DifficultyId, string[]>

	constructor(
		thesaurus: Thesaurus | undefined,
		private readonly rng: () => number = Math.random,
	) {
		this.pools = WORD_TIERS.map((tier) => {
			const raw = thesaurus?.[tier.name] ?? []
			return raw
				.map((w) => w.trim().toUpperCase())
				.filter(
					(w) => w.length >= tier.minLen && w.length <= tier.maxLen,
				)
		})
		this.recent = this.pools.map(() => [])

		for (const id of Object.keys(VOCABULARY) as DifficultyId[]) {
			const plan = VOCABULARY[id]
			const claimed = new Set<string>()
			const bands = new Map<WordBand, string[]>()
			for (const band of Object.keys(BAND_WORDS) as WordBand[]) {
				const words: string[] = []
				for (const raw of BAND_WORDS[band]) {
					const word = raw.trim().toUpperCase()
					if (word.length < plan.minLen || word.length > plan.maxLen)
						continue
					if (claimed.has(word)) continue
					claimed.add(word)
					words.push(word)
				}
				bands.set(band, words)
			}
			this.curated[id] = bands
			this.history[id] = []
		}
	}

	/** True when the thesaurus actually loaded. */
	get isUsable(): boolean {
		return this.pools.some((p) => p.length > 0)
	}

	/**
	 * @param wordsCompleted  position in the run
	 * @param difficulty      selects the curated vocabulary; omit for the
	 *                        legacy tiered thesaurus
	 * @param monsterType     kasa favours longer words within the difficulty
	 */
	pick(
		wordsCompleted: number,
		difficulty?: DifficultyId,
		monsterType?: Personality,
	): string {
		if (difficulty && this.curated[difficulty]) {
			const word = this.pickCurated(
				wordsCompleted,
				difficulty,
				monsterType,
			)
			if (word) return word
		}

		return this.pickTier(tierForWordsCompleted(wordsCompleted))
	}

	/** Draw from a specific tier (falls back downward if it is empty). */
	pickTier(tierIndex: number): string {
		// Walk down to the nearest non-empty pool so a missing bucket degrades
		// gracefully instead of returning garbage.
		for (let i = tierIndex; i >= 0; i--) {
			const word = this.pickFrom(i)
			if (word) return word
		}
		return 'YAKITSU'
	}

	private pickCurated(
		wordsCompleted: number,
		difficulty: DifficultyId,
		monsterType: Personality | undefined,
	): string | null {
		const weights = bandWeightsAt(VOCABULARY[difficulty], wordsCompleted)
		const seen = this.history[difficulty]
		const lastWord = seen[0]

		// Strictest filter first: nothing recent, and a different opening letter
		// to the last word. Relax step by step rather than ever stalling.
		const filters: Array<(w: string) => boolean> = [
			(w) => !seen.includes(w) && w[0] !== lastWord?.[0],
			(w) => !seen.includes(w),
			(w) => w !== lastWord,
			() => true,
		]

		for (const allow of filters) {
			const options: Array<{ weight: number; words: string[] }> = []
			for (const [band, pool] of this.curated[difficulty]) {
				const weight = weights[band] ?? 0
				if (weight <= 0) continue
				const words = pool.filter(allow)
				if (words.length > 0) options.push({ weight, words })
			}
			if (options.length === 0) continue

			const band = this.weighted(options, (o) => o.weight)
			const lengths = band.words.map((w) => w.length)
			const min = Math.min(...lengths)
			const range = Math.max(...lengths) - min
			const word = this.weighted(band.words, (text) =>
				monsterType === 'kasa' && range > 0
					? Math.exp((KASA_LENGTH_BIAS * (text.length - min)) / range)
					: 1,
			)

			seen.unshift(word)
			if (seen.length > RECENT_WINDOW) seen.length = RECENT_WINDOW
			return word
		}
		return null
	}

	private weighted<T>(items: T[], weightOf: (item: T) => number): T {
		let total = 0
		for (const item of items) total += weightOf(item)
		let roll = this.rng() * total
		for (const item of items) {
			roll -= weightOf(item)
			if (roll < 0) return item
		}
		return items[items.length - 1]
	}

	private pickFrom(tierIndex: number): string | null {
		const pool = this.pools[tierIndex]
		if (!pool || pool.length === 0) return null

		const seen = this.recent[tierIndex]
		// Skip the last few words, but always leave at least one candidate.
		const avoid = seen.slice(0, pool.length - 1)
		const candidates = pool.filter((w) => !avoid.includes(w))

		const word = candidates[Math.floor(this.rng() * candidates.length)]

		seen.unshift(word)
		if (seen.length > 3) seen.length = 3

		return word
	}
}
