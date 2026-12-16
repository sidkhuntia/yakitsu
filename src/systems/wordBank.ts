import { WORD_TIERS, tierForWordsCompleted } from './tuning'

type Thesaurus = Record<string, string[]>

declare global {
	interface Window {
		THESAURUS?: Thesaurus
	}
}

/**
 * Word selection.
 *
 * Two things matter for feel: the word must be *typeable* (never absurdly long
 * for the tier we promise) and it must not repeat back-to-back, which feels
 * broken when it happens.
 */
export class WordBank {
	private readonly pools: string[][]
	/** Last few words drawn, per tier, to avoid immediate repeats. */
	private readonly recent: string[][] = []

	/**
	 * @param rng  defaults to `Math.random`; pass a seeded stream for versus so
	 *             both players are dealt the same words.
	 */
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
	}

	/** True when the thesaurus actually loaded. */
	get isUsable(): boolean {
		return this.pools.some((p) => p.length > 0)
	}

	pick(wordsCompleted: number): string {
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
