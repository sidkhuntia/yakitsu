import { describe, expect, it } from 'vitest'
import wordsSource from '../../../../public/data/words/words.js?raw'
import { Arena } from '../arena'
import { mulberry32 } from '../../rng'
import { ENDLESS, VERSUS, endlessPace } from '../../tuning'

const THESAURUS = new Function(`${wordsSource}; return THESAURUS`)() as Record<
	string,
	string[]
>

interface Run {
	seconds: number
	words: number
	/** Mean monsters on the field over the first minute. */
	crowd: number
}

/**
 * A simulated typist: steady speed, a lock-on pause per word, and a small
 * error rate that costs a wasted keystroke and a surge.
 */
function survive(
	wpm: number,
	seed: number,
	errorRate = 0.03,
	capMs = 20 * 60_000,
): Run {
	const a = new Arena({
		seed,
		playerIndex: 0,
		difficulty: ENDLESS,
		thesaurus: THESAURUS,
		pace: endlessPace,
	})
	const rng = mulberry32(seed ^ 0x9e3779b9)
	const cps = (wpm * 5) / 60
	const step = 16
	let t = 0
	let owed = 0
	let cooldown = 0
	let crowdSum = 0
	let crowdN = 0
	while (!a.isOver && t < capMs) {
		a.update(step)
		t += step
		if (t <= 60_000) {
			crowdSum += a.enemies.length
			crowdN++
		}
		cooldown = Math.max(0, cooldown - step)
		if (cooldown > 0) continue
		owed += (cps * step) / 1000
		while (owed >= 1 && !a.isOver) {
			owed -= 1
			if (!a.locked) {
				const next = [...a.enemies].sort(
					(x, y) => y.travel - x.travel,
				)[0]
				if (!next) {
					owed = 0
					break
				}
				a.type(next.word[0])
				continue
			}
			const w = a.locked.word
			if (rng() < errorRate) {
				a.type(w[a.caret] === 'Q' ? 'Z' : 'Q')
				continue
			}
			const ev = a.type(w[a.caret])
			if (ev.some((e) => e.type === 'word')) {
				cooldown = VERSUS.lockOverheadMs
				owed = 0
			}
		}
	}
	return {
		seconds: Math.round(t / 1000),
		words: a.state.wordsCompleted,
		crowd: crowdSum / Math.max(1, crowdN),
	}
}

function median(wpm: number): Run {
	const runs = [11, 22, 33, 44, 55].map((s) => survive(wpm, s))
	runs.sort((x, y) => x.seconds - y.seconds)
	return runs[2]
}

/**
 * The endless contract: the wave outpaces everyone eventually, but a typist is
 * rewarded in proportion to their speed. Median of five seeds per speed.
 */
describe('endless pacing', () => {
	const curve = new Map(
		[25, 40, 45, 60, 100].map((wpm) => [wpm, median(wpm)]),
	)

	it('ends a slow typist inside a minute, but not instantly', () => {
		const r = curve.get(25) as Run
		expect(r.seconds).toBeGreaterThan(15)
		expect(r.seconds).toBeLessThan(60)
	})

	it('gives a 45 WPM typist about two minutes', () => {
		const r = curve.get(45) as Run
		expect(r.seconds).toBeGreaterThan(90)
		expect(r.seconds).toBeLessThan(180)
	})

	it('gives a 60 WPM typist a few minutes', () => {
		const r = curve.get(60) as Run
		expect(r.seconds).toBeGreaterThan(150)
		expect(r.seconds).toBeLessThan(420)
	})

	it('has no ceiling: even 100 WPM falls within fifteen minutes', () => {
		const r = curve.get(100) as Run
		expect(r.seconds).toBeGreaterThan(360)
		expect(r.seconds).toBeLessThan(900)
	})

	it('rewards speed monotonically', () => {
		const secs = [...curve.values()].map((r) => r.seconds)
		expect(secs).toEqual([...secs].sort((a, b) => a - b))
	})

	it('keeps a 40 WPM typist company in the first minute', () => {
		expect((curve.get(40) as Run).crowd).toBeGreaterThan(0.9)
	})
})
