import { describe, expect, it } from 'vitest'
import { BAND_WORDS, VOCABULARY, type WordBand } from '../../data/curatedWords'
import { WordBank, bandWeightsAt } from '../wordBank'
import { DIFFICULTIES, type DifficultyId } from '../tuning'

const IDS = Object.keys(DIFFICULTIES) as DifficultyId[]

/** Small deterministic PRNG (mulberry32) so statistical tests never flake. */
function seeded(seed: number): () => number {
	let a = seed >>> 0
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

const upper = (band: WordBand) => BAND_WORDS[band].map((w) => w.toUpperCase())

function bandOf(word: string): WordBand {
	for (const band of Object.keys(BAND_WORDS) as WordBand[]) {
		if (upper(band).includes(word)) return band
	}
	throw new Error(`word ${word} is not in any band`)
}

function draw(
	n: number,
	at: number,
	difficulty: DifficultyId,
	monster?: 'kasa' | 'oni',
	seed = 1,
): string[] {
	const bank = new WordBank(undefined, seeded(seed))
	return Array.from({ length: n }, () => bank.pick(at, difficulty, monster))
}

const avgLen = (words: string[]) =>
	words.reduce((s, w) => s + w.length, 0) / words.length

describe('curated vocabulary data', () => {
	it('contains only clean a-z words, with no duplicates across bands', () => {
		const all = Object.values(BAND_WORDS).flat()
		for (const w of all) expect(w).toMatch(/^[a-z]+$/)
		expect(new Set(all).size).toBe(all.length)
	})

	it('has enough words in each band to sustain variety', () => {
		for (const band of Object.keys(BAND_WORDS) as WordBand[]) {
			expect(BAND_WORDS[band].length).toBeGreaterThanOrEqual(50)
		}
	})

	it('keyframes are ordered and reference only populated bands', () => {
		for (const id of IDS) {
			const { keyframes } = VOCABULARY[id]
			for (let i = 1; i < keyframes.length; i++) {
				expect(keyframes[i].at).toBeGreaterThan(keyframes[i - 1].at)
			}
			for (const k of keyframes) {
				for (const band of Object.keys(k.weights) as WordBand[]) {
					expect(BAND_WORDS[band].length).toBeGreaterThan(0)
				}
			}
		}
	})

	it('interpolates band weights between keyframes', () => {
		const plan = VOCABULARY.medium
		const start = bandWeightsAt(plan, 0)
		const mid = bandWeightsAt(plan, 27.5)
		const end = bandWeightsAt(plan, 500)
		expect(start.moderate ?? 0).toBe(0)
		expect(mid.moderate ?? 0).toBeGreaterThan(0.25)
		expect(mid.moderate ?? 0).toBeLessThan(0.65)
		expect(end.moderate).toBe(0.8)
	})
})

describe('WordBank curated picking', () => {
	it('stays inside each difficulty length bounds across a whole run', () => {
		for (const id of IDS) {
			const { minLen, maxLen } = VOCABULARY[id]
			for (const at of [0, 10, 30, 60, 120]) {
				for (const word of draw(60, at, id)) {
					expect(word.length).toBeGreaterThanOrEqual(minLen)
					expect(word.length).toBeLessThanOrEqual(maxLen)
					expect(word).toMatch(/^[A-Z]+$/)
				}
			}
		}
	})

	it('Easy only ever uses familiar bands, even late in a run', () => {
		const familiar = new Set<WordBand>([
			'starter',
			'everyday',
			'comfortable',
		])
		for (const at of [0, 20, 60, 200]) {
			for (const word of draw(150, at, 'easy')) {
				expect(familiar.has(bandOf(word))).toBe(true)
				expect(word.length).toBeLessThanOrEqual(8)
			}
		}
	})

	it('Medium moves from common words to moderately complex ones', () => {
		const share = (at: number) =>
			draw(400, at, 'medium').filter((w) => bandOf(w) === 'moderate')
				.length / 400
		const early = share(0)
		const late = share(80)
		expect(early).toBe(0)
		expect(late).toBeGreaterThan(0.6)
		expect(avgLen(draw(400, 80, 'medium'))).toBeGreaterThan(
			avgLen(draw(400, 0, 'medium')),
		)
	})

	it('Hard raises the share of uncommon words and tricky letter patterns', () => {
		const hardShare = (at: number) => {
			const words = draw(400, at, 'hard')
			return (
				words.filter((w) =>
					['uncommon', 'challenge'].includes(bandOf(w)),
				).length / words.length
			)
		}
		const challengeShare = (at: number) =>
			draw(400, at, 'hard').filter((w) => bandOf(w) === 'challenge')
				.length / 400
		expect(hardShare(0)).toBeLessThan(0.35)
		expect(hardShare(90)).toBeGreaterThan(0.8)
		expect(challengeShare(90)).toBeGreaterThan(challengeShare(0) * 3)
	})

	it('I am God is never easy: rare, uncommon or awkward from word one', () => {
		const allowed = new Set<WordBand>(['uncommon', 'challenge', 'rare'])
		for (const at of [0, 30, 100]) {
			for (const word of draw(150, at, 'i-am-god')) {
				expect(allowed.has(bandOf(word))).toBe(true)
				expect(word.length).toBeGreaterThanOrEqual(6)
			}
		}
		const lateRare = draw(400, 80, 'i-am-god').filter(
			(w) => bandOf(w) === 'rare',
		).length
		expect(lateRare / 400).toBeGreaterThan(0.55)
	})

	it('difficulties are ordered by average word length late in a run', () => {
		const len = (id: DifficultyId) => avgLen(draw(400, 80, id))
		expect(len('easy')).toBeLessThan(len('medium'))
		expect(len('medium')).toBeLessThan(len('i-am-god'))
	})

	it('kasa favours longer words than other monsters, within bounds', () => {
		for (const id of IDS) {
			const { minLen, maxLen } = VOCABULARY[id]
			const at = 40
			const mush = draw(600, at, id, 'kasa')
			const skel = draw(600, at, id, 'oni')
			expect(avgLen(mush)).toBeGreaterThan(avgLen(skel))
			for (const w of mush) {
				expect(w.length).toBeGreaterThanOrEqual(minLen)
				expect(w.length).toBeLessThanOrEqual(maxLen)
			}
		}
	})

	it('kasa does not change which bands a difficulty may use', () => {
		for (const word of draw(300, 60, 'easy', 'kasa')) {
			expect(['starter', 'everyday', 'comfortable']).toContain(
				bandOf(word),
			)
		}
	})

	it('never repeats a word back-to-back and keeps a recent-word window', () => {
		for (const id of IDS) {
			for (const at of [0, 25, 90]) {
				const bank = new WordBank(undefined, seeded(7))
				const words = Array.from({ length: 300 }, () =>
					bank.pick(at, id, at > 50 ? 'kasa' : undefined),
				)
				for (let i = 1; i < words.length; i++) {
					expect(words[i]).not.toBe(words[i - 1])
				}
				// Nothing returns within the last 10 draws.
				for (let i = 0; i < words.length; i++) {
					expect(words.slice(Math.max(0, i - 10), i)).not.toContain(
						words[i],
					)
				}
			}
		}
	})

	it('avoids opening on the same letter twice in a row when it can', () => {
		for (const id of IDS) {
			const words = draw(300, 40, id)
			let same = 0
			for (let i = 1; i < words.length; i++) {
				if (words[i][0] === words[i - 1][0]) same++
			}
			expect(same).toBe(0)
		}
	})

	it('offers real variety over a run', () => {
		for (const id of IDS) {
			const unique = new Set(draw(200, 30, id))
			expect(unique.size).toBeGreaterThan(40)
		}
	})

	it('is deterministic for a given seed', () => {
		expect(draw(50, 20, 'hard', 'kasa', 99)).toEqual(
			draw(50, 20, 'hard', 'kasa', 99),
		)
	})

	it('ignores the thesaurus when a difficulty is given', () => {
		const bank = new WordBank({ three: ['ZZZ'] }, seeded(3))
		for (let i = 0; i < 30; i++) {
			expect(bank.pick(0, 'easy')).not.toBe('ZZZ')
		}
	})

	it('keeps the legacy tiered behaviour when no difficulty is given', () => {
		const bank = new WordBank({ three: ['CAT', 'DOG', 'SUN'] }, seeded(5))
		expect(['CAT', 'DOG', 'SUN']).toContain(bank.pick(0))
		expect(new WordBank(undefined).pick(0)).toBe('YAKITSU')
	})
})
