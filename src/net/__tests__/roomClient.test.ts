import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	RoomClient,
	socketUrl,
	type SocketLike,
	type Status,
} from '../roomClient'
import type { PeerMsg, ServerMsg } from '../protocol'

class FakeSocket implements SocketLike {
	static all: FakeSocket[] = []
	readyState = 0
	sent: unknown[] = []
	onopen: (() => void) | null = null
	onmessage: ((e: { data: unknown }) => void) | null = null
	onclose: (() => void) | null = null
	onerror: (() => void) | null = null
	constructor(readonly url: string) {
		FakeSocket.all.push(this)
	}
	send(d: string) {
		this.sent.push(JSON.parse(d))
	}
	close() {
		this.readyState = 3
		this.onclose?.()
	}
	// Test helpers.
	open() {
		this.readyState = 1
		this.onopen?.()
	}
	push(m: ServerMsg) {
		this.onmessage?.({ data: JSON.stringify(m) })
	}
	drop() {
		this.readyState = 3
		this.onclose?.()
	}
}

const ROOM = {
	code: 'KRAKEN-ABCD',
	phase: 'lobby' as const,
	difficulty: 'medium' as const,
	handicap: false,
	host: 0 as const,
	players: [null, null] as [null, null],
	matchId: 0,
}

function make(events = {}) {
	const c = new RoomClient(
		'KRAKEN-ABCD',
		'Sid',
		'token-12345678',
		(u) => new FakeSocket(u),
		'ws://x/api/room/KRAKEN-ABCD/ws',
		events,
	)
	c.connect()
	return { c, ws: () => FakeSocket.all[FakeSocket.all.length - 1] }
}

beforeEach(() => {
	FakeSocket.all = []
	vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('socketUrl', () => {
	it('matches the page origin and scheme', () => {
		expect(socketUrl('A-B', { protocol: 'https:', host: 'g.dev' })).toBe(
			'wss://g.dev/api/room/A-B/ws',
		)
		expect(
			socketUrl('A-B', { protocol: 'http:', host: 'localhost:5173' }),
		).toBe('ws://localhost:5173/api/room/A-B/ws')
	})
})

describe('RoomClient', () => {
	it('joins with its token as soon as the socket opens', () => {
		const { ws } = make()
		expect(ws().sent).toEqual([])
		ws().open()
		expect(ws().sent[0]).toEqual({
			t: 'join',
			token: 'token-12345678',
			name: 'Sid',
		})
	})

	it('reports its seat and the room from welcome', () => {
		const rooms: unknown[] = []
		const { c, ws } = make({
			room: (r: unknown, y: unknown) => rooms.push([r, y]),
		})
		ws().open()
		ws().push({ t: 'welcome', you: 1, room: { ...ROOM, host: 0 } })
		expect(c.slot).toBe(1)
		expect(c.isHost).toBe(false)
		expect(rooms).toHaveLength(1)
		ws().push({ t: 'room', room: { ...ROOM, host: 1 } })
		expect(c.isHost).toBe(true)
	})

	it('surfaces a start message with everything the match needs', () => {
		const starts: unknown[] = []
		const { ws } = make({ start: (s: unknown) => starts.push(s) })
		ws().open()
		ws().push({
			t: 'start',
			seed: 99,
			difficulty: 'hard',
			handicap: true,
			countdownMs: 3000,
			matchId: 2,
		})
		expect(starts).toEqual([
			{
				seed: 99,
				difficulty: 'hard',
				handicap: true,
				countdownMs: 3000,
				matchId: 2,
			},
		])
	})

	it('sends lobby actions, and drops them while disconnected', () => {
		const { c, ws } = make()
		c.ready(true)
		expect(ws().sent).toEqual([]) // not open yet
		ws().open()
		c.ready(true)
		c.config({ handicap: true })
		c.start()
		expect(ws().sent.slice(1)).toEqual([
			{ t: 'ready', ready: true },
			{ t: 'config', handicap: true },
			{ t: 'start' },
		])
	})

	it('ignores malformed and non-text frames', () => {
		const { ws } = make()
		ws().open()
		expect(() => {
			ws().onmessage?.({ data: 'not json' })
			ws().onmessage?.({ data: new ArrayBuffer(4) })
		}).not.toThrow()
	})

	it('reconnects with backoff and rejoins with the same token', () => {
		const statuses: Status[] = []
		const { ws } = make({ status: (s: Status) => statuses.push(s) })
		ws().open()
		ws().drop()
		expect(statuses[statuses.length - 1]).toBe('reconnecting')
		expect(FakeSocket.all).toHaveLength(1)
		vi.advanceTimersByTime(400)
		expect(FakeSocket.all).toHaveLength(2)
		ws().open()
		expect(ws().sent[0]).toMatchObject({
			t: 'join',
			token: 'token-12345678',
		})
		expect(statuses[statuses.length - 1]).toBe('open')
	})

	it('backs off further each time, then gives up', () => {
		const statuses: Status[] = []
		make({ status: (s: Status) => statuses.push(s) })
		for (let i = 0; i < 12; i++) {
			FakeSocket.all[FakeSocket.all.length - 1].drop()
			vi.advanceTimersByTime(6000)
		}
		expect(statuses[statuses.length - 1]).toBe('closed')
		// 1 original + 8 retries.
		expect(FakeSocket.all).toHaveLength(9)
	})

	it('does not reconnect after an intentional close', () => {
		const statuses: Status[] = []
		const { c } = make({ status: (s: Status) => statuses.push(s) })
		c.close()
		vi.advanceTimersByTime(10_000)
		expect(FakeSocket.all).toHaveLength(1)
		expect(statuses[statuses.length - 1]).toBe('closed')
	})
})

describe('matchLink', () => {
	function joined() {
		const m = make()
		m.ws().open()
		m.ws().push({ t: 'welcome', you: 0, room: ROOM })
		return { ...m, link: m.c.matchLink() }
	}

	it('forwards what you do and reports death', () => {
		const { ws, link } = joined()
		link.send({ t: 'send', kind: 'swarm' })
		link.reportDead()
		expect(ws().sent.slice(1)).toEqual([
			{ t: 'send', kind: 'swarm' },
			{ t: 'dead' },
		])
	})

	it('delivers the opponent to the scene', () => {
		const { ws, link } = joined()
		const got: PeerMsg[] = []
		link.onPeer((m) => got.push(m))
		ws().push({ t: 'peer', from: 1, m: { t: 'life', lives: 2 } })
		expect(got).toEqual([{ t: 'life', lives: 2 }])
	})

	it('translates the winner into "did you win"', () => {
		const { ws, link } = joined()
		const results: [boolean, string][] = []
		link.onOver((w, r) => results.push([w, r]))
		ws().push({ t: 'over', winner: 0, reason: 'dead' })
		ws().push({ t: 'over', winner: 1, reason: 'forfeit' })
		expect(results).toEqual([
			[true, 'dead'],
			[false, 'forfeit'],
		])
	})

	it('closing the link detaches the scene but keeps the room open', () => {
		const { c, ws, link } = joined()
		const got: PeerMsg[] = []
		link.onPeer((m) => got.push(m))
		link.close()
		ws().push({ t: 'peer', from: 1, m: { t: 'life', lives: 1 } })
		expect(got).toEqual([])
		expect(ws().readyState).toBe(1)
		expect(c.slot).toBe(0)
	})

	it('pings periodically while the match runs', () => {
		const { ws, link } = joined()
		link.update(3900)
		expect(
			ws().sent.filter((m) => (m as { t: string }).t === 'ping'),
		).toHaveLength(0)
		link.update(200)
		expect(
			ws().sent.filter((m) => (m as { t: string }).t === 'ping'),
		).toHaveLength(1)
	})
})

describe('forfeit', () => {
	it('reports a loss so the opponent is not left waiting', () => {
		const { c, ws } = make()
		ws().open()
		c.forfeit()
		expect(ws().sent[1]).toEqual({ t: 'dead' })
	})
})
