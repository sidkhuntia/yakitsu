import { describe, expect, it } from 'vitest'
import {
	makeRoomCode,
	normalizeCode,
	parseClientMsg,
	type ClientMsg,
} from '../protocol'
import {
	COUNTDOWN_MS,
	RoomLogic,
	type Effect,
	type JoinResult,
} from '../roomLogic'
import { mulberry32 } from '../../systems/rng'

const TOKEN_A = 'token-aaaaaaaa'
const TOKEN_B = 'token-bbbbbbbb'
const TOKEN_C = 'token-cccccccc'

function room() {
	return new RoomLogic('KRAKEN-ABCD', () => 123456)
}

/** Assert a join succeeded and return its effects. */
function joined(r: JoinResult): Effect[] {
	if (r.slot === null) throw new Error(`join refused: ${r.reason}`)
	return r.effects
}

/** Assert a handler returned effects, not an error reason. */
function ok(r: Effect[] | string): Effect[] {
	if (typeof r === 'string') throw new Error(`refused: ${r}`)
	return r
}

function twoReady() {
	const r = room()
	r.join(TOKEN_A, 'Sid')
	r.join(TOKEN_B, 'Mira')
	r.ready(0, true)
	r.ready(1, true)
	return r
}

describe('room codes', () => {
	it('makes well-formed codes that normalise to themselves', () => {
		const rng = mulberry32(1)
		for (let i = 0; i < 200; i++) {
			const code = makeRoomCode(rng)
			expect(normalizeCode(code)).toBe(code)
		}
	})

	it('accepts lowercase and padding, rejects junk', () => {
		expect(normalizeCode('  kraken-abcd ')).toBe('KRAKEN-ABCD')
		expect(normalizeCode('KRAKEN')).toBeNull()
		expect(normalizeCode('KRAKEN-ABC0')).toBeNull()
		expect(normalizeCode('../etc/passwd')).toBeNull()
		expect(normalizeCode('')).toBeNull()
	})

	it('has enough entropy that two draws almost never match', () => {
		const rng = mulberry32(2)
		const seen = new Set<string>()
		for (let i = 0; i < 5000; i++) seen.add(makeRoomCode(rng))
		expect(seen.size).toBeGreaterThan(4990)
	})
})

describe('parseClientMsg', () => {
	it('parses valid messages', () => {
		expect(parseClientMsg('{"t":"ready","ready":true}')).toEqual({
			t: 'ready',
			ready: true,
		})
		expect(parseClientMsg('{"t":"send","kind":"swarm"}')).toEqual({
			t: 'send',
			kind: 'swarm',
		})
		expect(parseClientMsg('{"t":"life","lives":2}')).toEqual({
			t: 'life',
			lives: 2,
		})
		expect(parseClientMsg('{"t":"config","handicap":true}')).toEqual({
			t: 'config',
			handicap: true,
		})
		expect(
			parseClientMsg(
				'{"t":"config","difficulty":"hard","handicap":false}',
			),
		).toEqual({ t: 'config', difficulty: 'hard', handicap: false })
	})

	it('rejects an empty or invalid config', () => {
		expect(parseClientMsg('{"t":"config"}')).toBeNull()
		expect(parseClientMsg('{"t":"config","handicap":"yes"}')).toBeNull()
	})

	it('rejects malformed, unknown and oversized input without throwing', () => {
		const bad: unknown[] = [
			'not json',
			'null',
			'[]',
			'{"t":"nope"}',
			'{"t":"send","kind":"nuke"}',
			'{"t":"life","lives":-1}',
			'{"t":"life","lives":1.5}',
			'{"t":"config","difficulty":"brutal"}',
			'{"t":"ready","ready":"yes"}',
			'{"t":"join","token":"short","name":"x"}',
			'x'.repeat(2000),
			42,
			undefined,
		]
		for (const b of bad) expect(parseClientMsg(b)).toBeNull()
	})

	it('cleans names and clamps their length', () => {
		const m = parseClientMsg(
			JSON.stringify({
				t: 'join',
				token: TOKEN_A,
				name: '  <script>alert(1)</script>   VeryLongNameThatKeepsGoing  ',
			}),
		)
		expect(m).toMatchObject({ t: 'join' })
		const name = (m as Extract<ClientMsg, { t: 'join' }>).name
		expect(name.length).toBeLessThanOrEqual(16)
		expect(name).not.toMatch(/[<>()]/)
	})

	it('falls back to a default name', () => {
		const m = parseClientMsg(
			JSON.stringify({ t: 'join', token: TOKEN_A, name: '###' }),
		) as Extract<ClientMsg, { t: 'join' }>
		expect(m.name).toBe('Player')
	})

	it('normalises typing progress to letters only', () => {
		const m = parseClientMsg(
			JSON.stringify({ t: 'typing', word: 'he-llo1', caret: 2, lane: 1 }),
		)
		expect(m).toEqual({ t: 'typing', word: 'HELLO', caret: 2, lane: 1 })
	})
})

describe('RoomLogic lobby', () => {
	it('seats the first player as host and the second beside them', () => {
		const r = room()
		const a = joined(r.join(TOKEN_A, 'Sid'))
		expect(a[0].msg).toMatchObject({ t: 'welcome', you: 0 })
		expect(r.view().host).toBe(0)
		const b = joined(r.join(TOKEN_B, 'Mira'))
		expect(b[0].msg).toMatchObject({ t: 'welcome', you: 1 })
		// The host is told someone arrived.
		expect(b[1]).toMatchObject({ to: 0, msg: { t: 'room' } })
	})

	it('refuses a third player', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.join(TOKEN_B, 'B')
		expect(r.join(TOKEN_C, 'C')).toEqual({
			slot: null,
			reason: 'room_full',
		})
	})

	it('treats a repeat token as a reconnect, not a new seat', () => {
		const r = room()
		r.join(TOKEN_A, 'Sid')
		r.join(TOKEN_B, 'Mira')
		const again = r.join(TOKEN_A, 'Sid')
		expect(again.slot).toBe(0)
		expect(r.view().players.filter(Boolean)).toHaveLength(2)
	})

	it('only the host can change the difficulty, and it clears ready', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.join(TOKEN_B, 'B')
		r.ready(0, true)
		r.ready(1, true)
		expect(r.config(1, { difficulty: 'hard' })).toBe('not_host')
		ok(r.config(0, { difficulty: 'hard' }))
		expect(r.view().difficulty).toBe('hard')
		expect(r.view().players.every((p) => p && !p.ready)).toBe(true)
	})

	it('the host can turn the handicap on and off, and it is shown to both', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.join(TOKEN_B, 'B')
		expect(r.view().handicap).toBe(false)
		ok(r.config(0, { handicap: true }))
		expect(r.view().handicap).toBe(true)
		expect(r.view().difficulty).toBe('medium')
		expect(r.config(1, { handicap: false })).toBe('not_host')
	})

	it('carries the handicap into the start message', () => {
		const r = twoReady()
		ok(r.config(0, { handicap: true }))
		r.ready(0, true)
		r.ready(1, true)
		const start = ok(r.start(0)).find((e) => e.msg.t === 'start')
		expect(start).toMatchObject({ msg: { handicap: true } })
	})

	it('will not start until both are ready, or for a non-host', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.join(TOKEN_B, 'B')
		r.ready(0, true)
		expect(r.start(0)).toBe('not_ready')
		r.ready(1, true)
		expect(r.start(1)).toBe('not_host')
		expect(r.start(0)).not.toBe('not_ready')
	})

	it('will not start alone', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.ready(0, true)
		expect(r.start(0)).toBe('not_ready')
	})

	it('frees the seat when someone leaves the lobby and promotes the host', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		r.join(TOKEN_B, 'B')
		r.leave(0)
		expect(r.view().players[0]).toBeNull()
		expect(r.view().host).toBe(1)
		// The seat is genuinely reusable.
		expect(r.join(TOKEN_C, 'C').slot).toBe(0)
	})

	it('reports an empty room', () => {
		const r = room()
		r.join(TOKEN_A, 'A')
		expect(r.isEmpty).toBe(false)
		r.leave(0)
		expect(r.isEmpty).toBe(true)
	})
})

describe('RoomLogic match', () => {
	it('starts with a shared seed and the chosen difficulty', () => {
		const r = twoReady()
		ok(r.config(0, { difficulty: 'hard' }))
		r.ready(0, true)
		r.ready(1, true)
		const fx = ok(r.start(0))
		const start = fx.find((e) => e.msg.t === 'start')
		expect(start).toMatchObject({
			to: 'all',
			msg: {
				t: 'start',
				seed: 123456,
				difficulty: 'hard',
				countdownMs: COUNTDOWN_MS,
				matchId: 1,
			},
		})
		expect(r.inMatch).toBe(true)
	})

	it('locks the room mid-match to strangers but not to the people in it', () => {
		const r = twoReady()
		ok(r.start(0))
		expect(r.join(TOKEN_C, 'C')).toEqual({
			slot: null,
			reason: 'match_in_progress',
		})
		expect(r.join(TOKEN_B, 'Mira').slot).toBe(1)
	})

	it('relays live play to the other player only, never back', () => {
		const r = twoReady()
		ok(r.start(0))
		const fx = ok(r.relay(0, { t: 'send', kind: 'swarm' }))
		expect(fx).toEqual([
			{
				to: 1,
				msg: { t: 'peer', from: 0, m: { t: 'send', kind: 'swarm' } },
			},
		])
	})

	it('refuses to relay outside a match', () => {
		const r = twoReady()
		expect(r.relay(0, { t: 'life', lives: 2 })).toBe('wrong_phase')
	})

	it('the first to report dead loses, and the room returns to the lobby', () => {
		const r = twoReady()
		ok(r.start(0))
		const fx = ok(r.dead(1))
		expect(fx[0]).toEqual({
			to: 'all',
			msg: { t: 'over', winner: 0, reason: 'dead' },
		})
		expect(r.inMatch).toBe(false)
		// Ready is cleared so a rematch is a deliberate choice.
		expect(r.view().players.every((p) => p && !p.ready)).toBe(true)
	})

	it('ignores a second dead report once the match is over', () => {
		const r = twoReady()
		ok(r.start(0))
		ok(r.dead(1))
		expect(r.dead(0)).toBe('wrong_phase')
	})

	it('holds a dropped player’s seat, then forfeits them', () => {
		const r = twoReady()
		ok(r.start(0))
		r.leave(1)
		expect(r.inMatch).toBe(true)
		expect(r.disconnectedSlots()).toEqual([1])
		const fx = r.forfeit(1)
		expect(fx[0]).toEqual({
			to: 'all',
			msg: { t: 'over', winner: 0, reason: 'forfeit' },
		})
		// The leaver's seat is gone so the room is not stuck.
		expect(r.view().players[1]).toBeNull()
	})

	it('does not forfeit a player who came back in time', () => {
		const r = twoReady()
		ok(r.start(0))
		r.leave(1)
		r.join(TOKEN_B, 'Mira')
		expect(r.forfeit(1)).toEqual([])
		expect(r.inMatch).toBe(true)
	})

	it('supports a rematch: ready up again, new match id and seed call', () => {
		const r = twoReady()
		ok(r.start(0))
		ok(r.dead(1))
		r.ready(0, true)
		r.ready(1, true)
		const fx = ok(r.start(0))
		expect(fx.find((e) => e.msg.t === 'start')).toMatchObject({
			msg: { matchId: 2 },
		})
	})

	it('survives a snapshot round trip, as it must across hibernation', () => {
		const r = twoReady()
		ok(r.start(0))
		const copy = RoomLogic.restore(
			JSON.parse(JSON.stringify(r.snapshot())),
			() => 1,
		)
		expect(copy.view()).toEqual(r.view())
		expect(ok(copy.dead(0))[0].msg).toMatchObject({ winner: 1 })
	})

	it('answers ping with pong to the sender only', () => {
		const r = twoReady()
		expect(ok(r.handle(0, { t: 'ping' }))).toEqual([
			{ to: 0, msg: { t: 'pong' } },
		])
	})
})
