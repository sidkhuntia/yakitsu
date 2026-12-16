import { describe, expect, it } from 'vitest'
import {
	ENDLESS_PACE,
	ENDLESS_START_WPM,
	endlessPace,
	endlessPaceFor,
	endlessWpm,
	type DifficultyId,
} from '../tuning'

const IDS: DifficultyId[] = ['easy', 'medium', 'hard', 'i-am-god']

describe('endless start pace', () => {
	it('opens at the chosen difficulty pace', () => {
		expect(ENDLESS_START_WPM).toEqual({
			easy: 20,
			medium: 35,
			hard: 50,
			'i-am-god': 70,
		})
		for (const id of IDS) {
			expect(endlessWpm(0, id)).toBe(ENDLESS_START_WPM[id])
		}
	})

	it('defaults to easy', () => {
		expect(endlessWpm(30_000)).toBe(endlessWpm(30_000, 'easy'))
		expect(endlessPace.msPerChar(30_000)).toBe(
			endlessPaceFor().msPerChar(30_000),
		)
	})

	it('adds the same acceleration on top of every start', () => {
		for (const atMs of [5_000, 30_000, 120_000]) {
			const gain = endlessWpm(atMs, 'easy') - ENDLESS_START_WPM.easy
			expect(gain).toBeGreaterThan(0)
			for (const id of IDS) {
				expect(
					endlessWpm(atMs, id) - ENDLESS_START_WPM[id],
				).toBeCloseTo(gain, 9)
			}
		}
		// Surge plus creep, nothing else.
		const t = 60_000
		const expected =
			ENDLESS_PACE.surgeWpm * (1 - Math.exp(-t / ENDLESS_PACE.surgeMs)) +
			ENDLESS_PACE.creepWpmPerMin
		expect(endlessWpm(t, 'hard') - 50).toBeCloseTo(expected, 9)
	})

	it('never stops getting faster', () => {
		for (const id of IDS) {
			let prev = endlessWpm(0, id)
			for (let t = 1000; t <= 600_000; t += 1000) {
				const now = endlessWpm(t, id)
				expect(now).toBeGreaterThan(prev)
				prev = now
			}
		}
	})

	it('derives ms per char from that difficulty wpm', () => {
		for (const id of IDS) {
			const pace = endlessPaceFor(id)
			for (const t of [0, 15_000, 90_000]) {
				expect(pace.msPerChar(t)).toBeCloseTo(
					60_000 / (endlessWpm(t, id) * 5),
					9,
				)
			}
		}
		expect(endlessPaceFor('i-am-god').msPerChar(0)).toBeLessThan(
			endlessPaceFor('easy').msPerChar(0),
		)
	})

	it('keeps crossing slack identical across difficulties', () => {
		for (const t of [0, 20_000, 200_000]) {
			for (const id of IDS) {
				expect(endlessPaceFor(id).slack(t)).toBe(endlessPace.slack(t))
			}
		}
	})
})
