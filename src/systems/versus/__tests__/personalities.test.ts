import { describe, expect, it } from 'vitest'
import { personalityFor, personalitySpeed } from '../personalities'

describe('endless personalities', () => {
	it('introduces each personality at its unlock', () => {
		expect(personalityFor(4, true, () => 0)).toBe('kappa')
		expect(personalityFor(7, true, () => 0)).toBe('kasa')
		expect(personalityFor(11, true, () => 0)).toBe('bakeneko')
	})

	it('uses the seeded draw among unlocked personalities', () => {
		expect(personalityFor(3, false, () => 0.99)).toBe('oni')
		expect(personalityFor(15, false, () => 0)).toBe('oni')
		expect(personalityFor(15, false, () => 0.3)).toBe('kappa')
		expect(personalityFor(15, false, () => 0.55)).toBe('kasa')
		expect(personalityFor(15, false, () => 0.99)).toBe('bakeneko')
	})

	it('makes kappa accelerate and kasa slower', () => {
		expect(personalitySpeed('kappa', 5000)).toBeGreaterThan(
			personalitySpeed('kappa', 1000),
		)
		expect(personalitySpeed('kasa', 0)).toBeLessThan(1)
	})
})

import { Arena } from '../arena'
import { ENDLESS, endlessPace, VERSUS } from '../../tuning'

function board(endless = true) {
	const a = new Arena({
		seed: 5,
		playerIndex: 0,
		difficulty: ENDLESS,
		thesaurus: undefined,
		pace: endless ? endlessPace : undefined,
	})
	a.update(VERSUS.firstSpawnMs)
	return a
}

it('applies only one dash during the reaction cooldown', () => {
	const a = board()
	const e = a.enemies[0]
	expect(e.personality).toBe('oni')
	e.personality = 'bakeneko'
	a.type(e.word[0])
	const before = e.travel
	a.type('!')
	expect(e.travel).toBeGreaterThan(before)
	const after = e.travel
	a.type('!')
	expect(e.travel).toBe(after)
})

it('awards one shield and a score bonus only in Endless', () => {
	for (const endless of [true, false]) {
		const a = board(endless)
		const s = a.state
		const finish = () => s.completeWord(6, 0, false).earned
		for (let i = 0; i < 3; i++) finish()
		const fourth = finish()
		expect(finish()).toBe(endless ? Math.floor(fourth * 1.15) : fourth)
		for (let i = 5; i < 20; i++) finish()
		expect(s.hasShield).toBe(endless)
		const e = a.enemies[0]
		a.type(e.word[0])
		a.type('!')
		expect(s.hasShield).toBe(false)
		expect(s.perfectStreak).toBe(0)
		expect(e.spikeUntilMs > a.clockMs).toBe(!endless)
	}
})
