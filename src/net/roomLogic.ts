import type { DifficultyId } from '../systems/tuning'
import type {
	ClientMsg,
	ErrorReason,
	PeerMsg,
	PlayerInfo,
	RoomView,
	ServerMsg,
	Slot,
} from './protocol'

/** Who an outbound message goes to. */
export type Target = Slot | 'all'

export interface Effect {
	to: Target
	msg: ServerMsg
}

/** How long the client counts down before the wave starts. */
export const COUNTDOWN_MS = 3000
/** How long a dropped player has to reconnect mid-match before they forfeit. */
export const RECONNECT_GRACE_MS = 10_000

interface Seat extends PlayerInfo {
	token: string
}

export interface RoomSnapshot {
	code: string
	phase: 'lobby' | 'playing'
	difficulty: DifficultyId
	handicap?: boolean
	host: Slot
	seats: [Seat | null, Seat | null]
	matchId: number
}

export type JoinResult =
	| { slot: Slot; effects: Effect[] }
	| { slot: null; reason: ErrorReason }

const other = (s: Slot): Slot => (s === 0 ? 1 : 0)

/**
 * The room's rules, with no I/O.
 *
 * The Durable Object is a thin shell around this: it owns sockets and storage,
 * and this owns who may do what. Keeping it pure means the whole lobby and
 * match lifecycle is tested without a Workers runtime.
 *
 * The server is a relay, not a referee. Each client simulates its own board
 * from the shared seed, so the server only needs to decide who is in the room,
 * when a match starts, and who won. That is also what keeps it inside the free
 * tier: no per-frame work, no game loop.
 */
export class RoomLogic {
	private seats: [Seat | null, Seat | null] = [null, null]
	private phase: 'lobby' | 'playing' = 'lobby'
	private difficulty: DifficultyId = 'medium'
	private handicap = false
	private host: Slot = 0
	private matchId = 0

	constructor(
		readonly code: string,
		/** Returns a fresh uint32. Injected so tests are deterministic. */
		private readonly randomSeed: () => number,
	) {}

	static restore(snap: RoomSnapshot, randomSeed: () => number): RoomLogic {
		const r = new RoomLogic(snap.code, randomSeed)
		r.seats = snap.seats
		r.phase = snap.phase
		r.difficulty = snap.difficulty
		r.handicap = snap.handicap ?? false
		r.host = snap.host
		r.matchId = snap.matchId
		return r
	}

	snapshot(): RoomSnapshot {
		return {
			code: this.code,
			phase: this.phase,
			difficulty: this.difficulty,
			handicap: this.handicap,
			host: this.host,
			seats: this.seats,
			matchId: this.matchId,
		}
	}

	view(): RoomView {
		const strip = (s: Seat | null): PlayerInfo | null =>
			s && {
				slot: s.slot,
				name: s.name,
				ready: s.ready,
				connected: s.connected,
			}
		return {
			code: this.code,
			phase: this.phase,
			difficulty: this.difficulty,
			handicap: this.handicap,
			host: this.host,
			players: [strip(this.seats[0]), strip(this.seats[1])],
			matchId: this.matchId,
		}
	}

	get isEmpty(): boolean {
		return this.seats.every((s) => s === null)
	}

	get anyConnected(): boolean {
		return this.seats.some((s) => s?.connected)
	}

	get inMatch(): boolean {
		return this.phase === 'playing'
	}

	/** Slots that have dropped and not come back. */
	disconnectedSlots(): Slot[] {
		return ([0, 1] as const).filter((i) => {
			const s = this.seats[i]
			return s !== null && !s.connected
		})
	}

	// ------------------------------------------------------------------ join

	join(token: string, name: string): JoinResult {
		const known = this.seats.findIndex((s) => s?.token === token)
		if (known >= 0) {
			const slot = known as Slot
			const seat = this.seats[slot] as Seat
			seat.connected = true
			seat.name = name
			return {
				slot,
				effects: [
					{
						to: slot,
						msg: { t: 'welcome', you: slot, room: this.view() },
					},
					{ to: other(slot), msg: { t: 'room', room: this.view() } },
				],
			}
		}

		if (this.phase === 'playing') return this.refuse('match_in_progress')
		const free = this.seats.findIndex((s) => s === null)
		if (free < 0) return this.refuse('room_full')

		const slot = free as Slot
		this.seats[slot] = { slot, name, ready: false, connected: true, token }
		if (this.seats[other(slot)] === null) this.host = slot
		return {
			slot,
			effects: [
				{
					to: slot,
					msg: { t: 'welcome', you: slot, room: this.view() },
				},
				{ to: other(slot), msg: { t: 'room', room: this.view() } },
			],
		}
	}

	private refuse(reason: ErrorReason): JoinResult {
		return { slot: null, reason }
	}

	// ----------------------------------------------------------------- leave

	/**
	 * A socket closed. In the lobby the seat is freed; mid-match it is held for
	 * `RECONNECT_GRACE_MS`, after which the shell calls `forfeit`.
	 */
	leave(slot: Slot): Effect[] {
		const seat = this.seats[slot]
		if (!seat) return []
		if (this.phase === 'playing') {
			seat.connected = false
			return [{ to: other(slot), msg: { t: 'room', room: this.view() } }]
		}
		this.seats[slot] = null
		if (this.host === slot && this.seats[other(slot)])
			this.host = other(slot)
		// Anyone left must re-confirm against whoever arrives next.
		for (const s of this.seats) if (s) s.ready = false
		return [{ to: 'all', msg: { t: 'room', room: this.view() } }]
	}

	/** The grace period ran out on a dropped player. */
	forfeit(slot: Slot): Effect[] {
		if (this.phase !== 'playing') return []
		const seat = this.seats[slot]
		if (!seat || seat.connected) return []
		return this.finish(other(slot), 'forfeit')
	}

	// ------------------------------------------------------------- lobby ops

	ready(slot: Slot, ready: boolean): Effect[] | ErrorReason {
		if (this.phase !== 'lobby') return 'wrong_phase'
		const seat = this.seats[slot]
		if (!seat) return 'not_joined'
		seat.ready = ready
		return [{ to: 'all', msg: { t: 'room', room: this.view() } }]
	}

	config(
		slot: Slot,
		patch: { difficulty?: DifficultyId; handicap?: boolean },
	): Effect[] | ErrorReason {
		if (this.phase !== 'lobby') return 'wrong_phase'
		if (slot !== this.host) return 'not_host'
		if (patch.difficulty !== undefined) this.difficulty = patch.difficulty
		if (patch.handicap !== undefined) this.handicap = patch.handicap
		// Changing the rules voids everyone's "ready".
		for (const s of this.seats) if (s) s.ready = false
		return [{ to: 'all', msg: { t: 'room', room: this.view() } }]
	}

	start(slot: Slot): Effect[] | ErrorReason {
		if (this.phase !== 'lobby') return 'wrong_phase'
		if (slot !== this.host) return 'not_host'
		const [a, b] = this.seats
		if (!a || !b || !a.ready || !b.ready) return 'not_ready'

		this.phase = 'playing'
		this.matchId++
		return [
			{
				to: 'all',
				msg: {
					t: 'start',
					seed: this.randomSeed() >>> 0,
					difficulty: this.difficulty,
					handicap: this.handicap,
					countdownMs: COUNTDOWN_MS,
					matchId: this.matchId,
				},
			},
			{ to: 'all', msg: { t: 'room', room: this.view() } },
		]
	}

	// ---------------------------------------------------------------- in-match

	/** Forward one player's live state to the other. Never echoed back. */
	relay(slot: Slot, m: PeerMsg): Effect[] | ErrorReason {
		if (this.phase !== 'playing') return 'wrong_phase'
		if (!this.seats[slot]) return 'not_joined'
		return [{ to: other(slot), msg: { t: 'peer', from: slot, m } }]
	}

	/** A player ran out of lives. The first to report loses. */
	dead(slot: Slot): Effect[] | ErrorReason {
		if (this.phase !== 'playing') return 'wrong_phase'
		if (!this.seats[slot]) return 'not_joined'
		return this.finish(other(slot), 'dead')
	}

	private finish(winner: Slot, reason: 'dead' | 'forfeit'): Effect[] {
		this.phase = 'lobby'
		for (const s of this.seats) {
			if (!s) continue
			s.ready = false
		}
		// A forfeiter who never came back would hold their seat forever.
		for (const slot of [0, 1] as const) {
			const s = this.seats[slot]
			if (s && !s.connected) this.seats[slot] = null
		}
		if (!this.seats[this.host]) this.host = other(this.host)
		return [
			{ to: 'all', msg: { t: 'over', winner, reason } },
			{ to: 'all', msg: { t: 'room', room: this.view() } },
		]
	}

	// --------------------------------------------------------------- dispatch

	/** Route one validated client message from a joined player. */
	handle(slot: Slot, msg: ClientMsg): Effect[] | ErrorReason {
		switch (msg.t) {
			case 'ready':
				return this.ready(slot, msg.ready)
			case 'config':
				return this.config(slot, msg)
			case 'start':
				return this.start(slot)
			case 'dead':
				return this.dead(slot)
			case 'ping':
				return [{ to: slot, msg: { t: 'pong' } }]
			case 'typing':
			case 'send':
			case 'life':
				return this.relay(slot, msg)
			case 'join':
				return 'bad_message'
		}
	}
}
