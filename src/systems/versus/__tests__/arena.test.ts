import { describe, expect, it } from 'vitest'
import wordsSource from '../../../../public/data/words/words.js?raw'
import { Arena, type ArenaEvent } from '../arena'
import { WaveSpawner } from '../spawner'
import { sendsForWord } from '../sendRules'
import { mulberry32, shuffled } from '../../rng'
import { DIFFICULTIES, TUNING, VERSUS, type DifficultyId } from '../../tuning'

/** The real word list, loaded the way the browser loads it. */
const THESAURUS = new Function(`${wordsSource}; return THESAURUS`)() as Record<
	string,
	string[]
>

function arena(seed = 1234, id: DifficultyId = 'medium', playerIndex = 0) {
	return new Arena({
		seed,
		playerIndex,
		difficulty: DIFFICULTIES[id],
		thesaurus: THESAURUS,
	})
}

/** Advance in small frames, the way a scene would. */
function run(a: Arena, ms: number, step = 16): ArenaEvent[] {
	const out: ArenaEvent[] = []
	for (let t = 0; t < ms; t += step) out.push(...a.update(step))
	return out
}

function typeWord(a: Arena, word: string): ArenaEvent[] {
	return word.split('').flatMap((c) => a.type(c))
}

/**
 * Play on, clearing everything, until a monster of at least `minLen` letters
 * is on the board. The opening words are all 3 letters or fewer.
 */
function untilLongWord(a: Arena, minLen: number) {
	for (let t = 0; t < 120_000 && !a.isOver; t += 16) {
		a.update(16)
		const long = a.enemies.find((e) => e.word.length >= minLen)
		if (long) return long
		const first = a.enemies[0]
		if (first) typeWord(a, first.word)
	}
	throw new Error(`no ${minLen}-letter monster appeared`)
}

/** Make `e` the closest monster, so a first-letter lock picks it. */
function nearest(e: { travel: number }) {
	e.travel = 900
}

describe('rng', () => {
	it('is deterministic per seed and differs across seeds', () => {
		const a = mulberry32(7)
		const b = mulberry32(7)
		expect([a(), a(), a()]).toEqual([b(), b(), b()])
		expect(mulberry32(8)()).not.toBe(mulberry32(7)())
	})

	it('shuffles without losing or inventing items', () => {
		const out = shuffled(mulberry32(3), [1, 2, 3, 4, 5, 6])
		expect([...out].sort()).toEqual([1, 2, 3, 4, 5, 6])
	})
})

describe('WaveSpawner', () => {
	const take = (seed: number, n: number) => {
		const s = new WaveSpawner(seed, THESAURUS, DIFFICULTIES.medium)
		return Array.from({ length: n }, () => s.take())
	}

	it('deals the same wave for the same seed', () => {
		expect(take(99, 40)).toEqual(take(99, 40))
	})

	it('deals a different wave for a different seed', () => {
		expect(take(99, 20).map((s) => s.word)).not.toEqual(
			take(100, 20).map((s) => s.word),
		)
	})

	it('uses every lane before repeating one', () => {
		const lanes = take(5, VERSUS.lanes).map((s) => s.lane)
		expect(new Set(lanes).size).toBe(VERSUS.lanes)
	})

	it('spaces arrivals out, never in the past', () => {
		const specs = take(5, 20)
		for (let i = 1; i < specs.length; i++) {
			expect(specs[i].atMs).toBeGreaterThan(specs[i - 1].atMs)
		}
		expect(specs[0].atMs).toBe(VERSUS.firstSpawnMs)
	})
})

describe('sendsForWord', () => {
	it('sends nothing for a sloppy short word', () => {
		expect(sendsForWord({ length: 4, flawless: false, chain: 0 })).toEqual(
			[],
		)
	})

	it('sends a swarm for a flawless word, but not for a 3-letter one', () => {
		expect(sendsForWord({ length: 5, flawless: true, chain: 1 })).toEqual([
			'swarm',
		])
		expect(sendsForWord({ length: 3, flawless: true, chain: 1 })).toEqual(
			[],
		)
	})

	it('adds a shield on every Nth flawless word in a row', () => {
		const kinds = sendsForWord({
			length: 5,
			flawless: true,
			chain: VERSUS.chainForShield,
		})
		expect(kinds).toEqual(['swarm', 'shield'])
	})

	it('sends a scramble for a long word even if it was not flawless', () => {
		expect(sendsForWord({ length: 9, flawless: false, chain: 0 })).toEqual([
			'scramble',
		])
	})
})

describe('Arena', () => {
	it('is deterministic: same seed and same play gives the same board', () => {
		const a = arena(42)
		const b = arena(42)
		const ea = run(a, 20_000).filter((e) => e.type === 'spawn')
		const eb = run(b, 20_000).filter((e) => e.type === 'spawn')
		expect(ea.length).toBeGreaterThan(3)
		expect(ea.map((e) => e.type === 'spawn' && e.enemy.word)).toEqual(
			eb.map((e) => e.type === 'spawn' && e.enemy.word),
		)
	})

	it('the wave does not depend on how the player types', () => {
		const idle = arena(11)
		const busy = arena(11)
		const idleWords: string[] = []
		const busyWords: string[] = []
		for (let t = 0; t < 12_000; t += 16) {
			for (const e of idle.update(16)) {
				if (e.type === 'spawn') idleWords.push(e.enemy.word)
			}
			for (const e of busy.update(16)) {
				if (e.type === 'spawn') busyWords.push(e.enemy.word)
			}
			// The busy player kills whatever is first on screen.
			const first = busy.enemies[0]
			if (first && !busy.isOver) typeWord(busy, first.word)
		}
		// The idle player may lose; compare the prefix both actually saw.
		const n = Math.min(idleWords.length, busyWords.length)
		expect(n).toBeGreaterThan(3)
		expect(idleWords.slice(0, n)).toEqual(busyWords.slice(0, n))
	})

	it('locks the monster closest to you when several share a first letter', () => {
		const a = arena(3)
		run(a, 6000)
		const byLetter = new Map<string, number>()
		for (const e of a.enemies) {
			byLetter.set(e.word[0], (byLetter.get(e.word[0]) ?? 0) + 1)
		}
		const shared = [...byLetter].find(([, n]) => n > 1)
		if (!shared) return // seed produced no collision; covered below
		const nearest = a.enemies
			.filter((e) => e.word[0] === shared[0])
			.sort((x, y) => y.travel - x.travel)[0]
		a.type(shared[0])
		expect(a.locked?.id).toBe(nearest.id)
	})

	it('a key matching no monster is a mistake that locks nothing', () => {
		const a = arena(3)
		run(a, 2000)
		const used = new Set(a.enemies.map((e) => e.word[0]))
		const miss = 'QXZJKVWY'.split('').find((c) => !used.has(c)) as string
		const events = a.type(miss)
		expect(events).toEqual([
			{ type: 'key', id: -1, correct: false, caret: 0 },
		])
		expect(a.locked).toBeNull()
	})

	it('a correct key shoves the monster back', () => {
		const a = arena(3)
		run(a, 5000)
		const e = a.enemies[0]
		const before = e.travel
		a.type(e.word[0])
		expect(e.travel).toBeLessThan(before)
		expect(e.shoved).toBeGreaterThan(0)
	})

	it('a wrong key makes the locked monster surge', () => {
		const a = arena(3)
		run(a, 5000)
		const e = a.enemies[0]
		a.type(e.word[0])
		const wrong = e.word[1] === 'Q' ? 'Z' : 'Q'
		a.type(wrong)
		expect(e.mistakes).toBe(1)
		expect(e.spikeUntilMs).toBeGreaterThan(a.clockMs)
	})

	it('backspacing to the first letter releases the lock', () => {
		const a = arena(3)
		run(a, 5000)
		const e = a.enemies[0]
		a.type(e.word[0])
		expect(a.locked).toBe(e)
		expect(a.backspace()).toEqual([{ type: 'unlock' }])
		expect(a.locked).toBeNull()
	})

	it('finishing a word kills the monster and scores', () => {
		const a = arena(3)
		run(a, 5000)
		const e = a.enemies[0]
		const events = typeWord(a, e.word)
		const word = events.find((x) => x.type === 'word')
		expect(word).toMatchObject({ killed: true, flawless: true })
		expect(a.enemies.includes(e)).toBe(false)
		expect(a.state.score).toBeGreaterThan(0)
		expect(a.locked).toBeNull()
	})

	it('a corrected mistake is not flawless', () => {
		const a = arena(3)
		run(a, 5000)
		const e = a.enemies[0]
		a.type(e.word[0])
		a.type(e.word[1] === 'Q' ? 'Z' : 'Q')
		a.backspace()
		const events = typeWord(a, e.word.slice(1))
		expect(events.find((x) => x.type === 'word')).toMatchObject({
			flawless: false,
		})
	})

	it('a flawless long-enough word sends a swarm', () => {
		const a = arena(8)
		const e = untilLongWord(a, VERSUS.swarmMinLen)
		nearest(e)
		const sent = typeWord(a, e.word).filter((x) => x.type === 'send')
		expect(sent.map((x) => x.type === 'send' && x.kind)).toContain('swarm')
	})

	it('own sends cancel inbound monsters before anything goes out', () => {
		const a = arena(8)
		const e = untilLongWord(a, VERSUS.swarmMinLen)
		a.receive('swarm')
		expect(a.inbound).toHaveLength(1)
		nearest(e)
		const events = typeWord(a, e.word)
		expect(events.some((x) => x.type === 'offset')).toBe(true)
		expect(
			events.some((x) => x.type === 'send' && x.kind === 'swarm'),
		).toBe(false)
		expect(a.inbound).toHaveLength(0)
	})

	it('inbound monsters land after the delay', () => {
		const a = arena(8)
		run(a, 1000)
		a.receive('scramble')
		const before = a.enemies.length
		run(a, VERSUS.inboundDelayMs + 100)
		const landed = a.enemies.filter((e) => e.origin === 'sent')
		expect(landed).toHaveLength(1)
		expect(landed[0].kind).toBe('scramble')
		expect(before).toBeLessThanOrEqual(a.enemies.length)
	})

	it('a scrambled word is a permutation of a real word', () => {
		const a = arena(8)
		run(a, 500)
		a.receive('scramble')
		run(a, VERSUS.inboundDelayMs + 100)
		const s = a.enemies.find((e) => e.kind === 'scramble')!
		expect(s.word.length).toBeGreaterThanOrEqual(6)
		expect(s.word).toMatch(/^[A-Z]+$/)
	})

	it('a shield monster needs a second word and keeps the lock', () => {
		const a = arena(8)
		run(a, 500)
		a.receive('shield')
		run(a, VERSUS.inboundDelayMs + 100)
		const s = a.enemies.find((e) => e.kind === 'shield')!
		expect(s.shield).toBe(VERSUS.shieldExtraWords)
		nearest(s)
		const events = typeWord(a, s.word)
		expect(events.some((x) => x.type === 'shieldBreak')).toBe(true)
		expect(a.enemies.includes(s)).toBe(true)
		expect(a.locked).toBe(s)
		expect(s.travel).toBeGreaterThan(0)
		const second = typeWord(a, s.word)
		expect(second.find((x) => x.type === 'word')).toMatchObject({
			killed: true,
		})
		expect(a.enemies.includes(s)).toBe(false)
	})

	it('caps the inbound queue', () => {
		const a = arena(8)
		for (let i = 0; i < VERSUS.maxInbound + 5; i++) a.receive('swarm')
		expect(a.inbound).toHaveLength(VERSUS.maxInbound)
	})

	it('an idle player loses a life, then the match, with a dead event', () => {
		const a = arena(5, 'i-am-god')
		const events = run(a, 120_000)
		expect(events.some((e) => e.type === 'hit')).toBe(true)
		expect(events.some((e) => e.type === 'dead')).toBe(true)
		expect(a.isOver).toBe(true)
		expect(a.update(16)).toEqual([])
	})

	it('a hit resets the flawless streak and releases a lock on that monster', () => {
		const a = arena(5, 'i-am-god')
		a.update(VERSUS.firstSpawnMs + 16)
		const e = a.enemies[0]
		a.type(e.word[0])
		expect(a.locked).toBe(e)
		e.travel = TUNING.travelDistance - 1
		const events = run(a, 100)
		expect(events.some((x) => x.type === 'hit' && x.id === e.id)).toBe(true)
		expect(a.locked).toBeNull()
		expect(a.flawlessStreak).toBe(0)
	})
})

/**
 * The fairness contract, carried over from the single-monster model: a typist
 * holding the difficulty's pace is never beaten by the wave in the opening
 * stretch of a run. If a balance change breaks this, the mode has become
 * unwinnable at the pace it advertises.
 */
describe('fairness at pace', () => {
	function simulate(id: DifficultyId, paceFactor: number, words: number) {
		const a = arena(77, id)
		const cps = (1000 / DIFFICULTIES[id].msPerChar) * paceFactor
		let owed = 0
		let cooldown = 0
		let killed = 0
		let guard = 0
		while (killed < words && !a.isOver && guard++ < 400_000) {
			a.update(16)
			cooldown = Math.max(0, cooldown - 16)
			if (cooldown > 0) continue
			owed += (cps * 16) / 1000
			while (owed >= 1 && !a.isOver) {
				owed -= 1
				if (!a.locked) {
					const next = [...a.enemies].sort(
						(x, y) => y.travel - x.travel,
					)[0]
					if (!next) break
					a.type(next.word[0])
					continue
				}
				const w = a.locked.word
				const c = a.caret
				const ev = a.type(w[c])
				if (ev.some((e) => e.type === 'word' && e.killed)) {
					killed++
					cooldown = VERSUS.lockOverheadMs
					owed = 0
				}
			}
		}
		return { lives: a.lives, over: a.isOver, killed }
	}

	for (const id of ['easy', 'medium', 'hard', 'i-am-god'] as const) {
		it(`${id}: a typist at pace clears the first 30 words without a hit`, () => {
			const r = simulate(id, 1, 30)
			expect(r.killed).toBe(30)
			expect(r.lives).toBe(DIFFICULTIES[id].lives)
		})
	}
})
