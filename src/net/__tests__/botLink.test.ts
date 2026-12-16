import { describe, expect, it } from 'vitest'
import { BotLink } from '../botLink'
import type { PeerMsg } from '../protocol'

const WORDS = ['CAT', 'LANTERN', 'RIVER', 'EMBER', 'QUARTZ', 'HARBOR']

function bot(over: Partial<ConstructorParameters<typeof BotLink>[0]> = {}) {
	return new BotLink({
		wpm: 60,
		lives: 3,
		words: WORDS,
		seed: 7,
		...over,
	})
}

function collect(b: BotLink, ms: number): PeerMsg[] {
	const out: PeerMsg[] = []
	b.onPeer((m) => out.push(m))
	for (let t = 0; t < ms; t += 16) b.update(16)
	return out
}

describe('BotLink', () => {
	it('types at roughly its stated speed', () => {
		// 60 wpm = 5 keys/sec, so ~300 keys in a minute.
		const keys = collect(bot({ wpm: 60 }), 60_000).filter(
			(m) => m.t === 'typing',
		)
		expect(keys.length).toBeGreaterThan(240)
		expect(keys.length).toBeLessThan(360)
	})

	it('is deterministic for a seed', () => {
		expect(collect(bot(), 20_000)).toEqual(collect(bot(), 20_000))
	})

	it('sends monsters over a long run, like a real opponent', () => {
		const sends = collect(bot({ flawlessChance: 1 }), 90_000).filter(
			(m) => m.t === 'send',
		)
		expect(sends.length).toBeGreaterThan(3)
	})

	it('loses a life when your sends leak through, and the match ends at zero', () => {
		const b = bot({ leakChance: 1, lives: 2 })
		const seen: PeerMsg[] = []
		let result: [boolean, string] | null = null
		b.onPeer((m) => seen.push(m))
		b.onOver((w, r) => (result = [w, r]))
		b.send({ t: 'send', kind: 'swarm' })
		expect(seen).toContainEqual({ t: 'life', lives: 1 })
		expect(result).toBeNull()
		b.send({ t: 'send', kind: 'swarm' })
		expect(result).toEqual([true, 'dead'])
	})

	it('ignores your typing progress and stops once you are dead', () => {
		const b = bot({ leakChance: 1 })
		const seen: PeerMsg[] = []
		b.onPeer((m) => seen.push(m))
		b.send({ t: 'typing', word: 'X', caret: 1, lane: 0 })
		expect(seen).toEqual([])
		b.reportDead()
		for (let t = 0; t < 2000; t += 16) b.update(16)
		expect(seen).toEqual([])
	})
})
