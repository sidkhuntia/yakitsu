import type { MatchLink } from './link'
import {
	encode,
	type ClientMsg,
	type ErrorReason,
	type PeerMsg,
	type RoomView,
	type ServerMsg,
	type Slot,
} from './protocol'
import type { DifficultyId } from '../systems/tuning'

/** The slice of the browser WebSocket this client uses, so tests can fake it. */
export interface SocketLike {
	readonly readyState: number
	send(data: string): void
	close(): void
	onopen: (() => void) | null
	onmessage: ((e: { data: unknown }) => void) | null
	onclose: (() => void) | null
	onerror: (() => void) | null
}

export type SocketFactory = (url: string) => SocketLike

export type Status = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface StartInfo {
	seed: number
	difficulty: DifficultyId
	handicap: boolean
	countdownMs: number
	matchId: number
}

export interface RoomEvents {
	status?(s: Status): void
	room?(room: RoomView, you: Slot): void
	start?(info: StartInfo): void
	error?(reason: ErrorReason): void
}

const OPEN = 1
/** Delay before each reconnect attempt, then it gives up. */
const BACKOFF_MS = [400, 800, 1600, 3200, 5000, 5000, 5000, 5000]
const PING_EVERY_MS = 4000

/** `wss://host/api/room/CODE/ws`, matching the page's own origin. */
export function socketUrl(
	code: string,
	loc: { protocol: string; host: string },
): string {
	const scheme = loc.protocol === 'https:' ? 'wss' : 'ws'
	return `${scheme}://${loc.host}/api/room/${encodeURIComponent(code)}/ws`
}

/**
 * One player's connection to a room.
 *
 * Owns the socket, the reconnect loop and the lobby state; the match scene sees
 * it only through `matchLink()`. The seat is identified by `token`, so a
 * reconnect (or a refreshed tab) reclaims it instead of taking a new one.
 */
export class RoomClient {
	private socket: SocketLike | null = null
	private attempt = 0
	private closedByUs = false
	private retryTimer: ReturnType<typeof setTimeout> | null = null

	private you: Slot | null = null
	private lastRoom: RoomView | null = null
	private peerCb: ((m: PeerMsg) => void) | null = null
	private overCb:
		| ((youWon: boolean, reason: 'dead' | 'forfeit') => void)
		| null = null

	private sincePing = 0
	private pingSentAt = 0
	private latency = 0

	constructor(
		readonly code: string,
		private readonly name: string,
		private readonly token: string,
		private readonly makeSocket: SocketFactory,
		private readonly url: string,
		private readonly events: RoomEvents = {},
	) {}

	get slot(): Slot | null {
		return this.you
	}

	get room(): RoomView | null {
		return this.lastRoom
	}

	get latencyMs(): number {
		return this.latency
	}

	get isHost(): boolean {
		return this.you !== null && this.lastRoom?.host === this.you
	}

	// ----------------------------------------------------------- connection

	connect(): void {
		this.closedByUs = false
		this.open('connecting')
	}

	private open(status: Status): void {
		this.events.status?.(status)
		const ws = this.makeSocket(this.url)
		this.socket = ws
		ws.onopen = () => {
			this.attempt = 0
			this.events.status?.('open')
			this.send({ t: 'join', token: this.token, name: this.name })
		}
		ws.onmessage = (e) => this.onMessage(e.data)
		ws.onerror = () => {}
		ws.onclose = () => {
			if (this.socket !== ws) return
			this.socket = null
			if (this.closedByUs) return this.events.status?.('closed')
			this.scheduleRetry()
		}
	}

	private scheduleRetry(): void {
		if (this.attempt >= BACKOFF_MS.length) {
			this.events.status?.('closed')
			return
		}
		const delay = BACKOFF_MS[this.attempt++]
		this.events.status?.('reconnecting')
		this.retryTimer = setTimeout(() => this.open('reconnecting'), delay)
	}

	/** Leave the room for good. */
	close(): void {
		this.closedByUs = true
		if (this.retryTimer) clearTimeout(this.retryTimer)
		this.retryTimer = null
		const ws = this.socket
		this.socket = null
		ws?.close()
		this.events.status?.('closed')
	}

	// ------------------------------------------------------------ messages

	private send(m: ClientMsg): void {
		const ws = this.socket
		if (ws && ws.readyState === OPEN) ws.send(encode(m))
	}

	private onMessage(raw: unknown): void {
		if (typeof raw !== 'string') return
		let m: ServerMsg
		try {
			m = JSON.parse(raw) as ServerMsg
		} catch {
			return
		}
		switch (m.t) {
			case 'welcome':
				this.you = m.you
				this.lastRoom = m.room
				this.events.room?.(m.room, m.you)
				return
			case 'room':
				this.lastRoom = m.room
				if (this.you !== null) this.events.room?.(m.room, this.you)
				return
			case 'start':
				this.events.start?.({
					seed: m.seed,
					difficulty: m.difficulty,
					handicap: m.handicap,
					countdownMs: m.countdownMs,
					matchId: m.matchId,
				})
				return
			case 'peer':
				this.peerCb?.(m.m)
				return
			case 'over':
				this.overCb?.(m.winner === this.you, m.reason)
				return
			case 'pong':
				this.latency = Math.max(
					0,
					Math.round(performance.now() - this.pingSentAt),
				)
				return
			case 'error':
				this.events.error?.(m.reason)
				return
		}
	}

	// -------------------------------------------------------------- lobby

	ready(ready: boolean): void {
		this.send({ t: 'ready', ready })
	}

	config(patch: { difficulty?: DifficultyId; handicap?: boolean }): void {
		this.send({ t: 'config', ...patch })
	}

	start(): void {
		this.send({ t: 'start' })
	}

	/**
	 * Give up a match this page cannot resume (e.g. after a refresh: the board
	 * lived in the old page). Counts as a loss, so the opponent is not left
	 * waiting on a ghost.
	 */
	forfeit(): void {
		this.send({ t: 'dead' })
	}

	// -------------------------------------------------------------- match

	/**
	 * The match scene's view of this connection. Closing it detaches the scene
	 * but keeps the room open, so the lobby is still there for a rematch.
	 */
	matchLink(): MatchLink {
		const latency = (): number => this.latency
		return {
			send: (m) => this.send(m),
			reportDead: () => this.send({ t: 'dead' }),
			update: (dt) => this.tick(dt),
			onPeer: (cb) => {
				this.peerCb = cb
			},
			onOver: (cb) => {
				this.overCb = cb
			},
			close: () => {
				this.peerCb = null
				this.overCb = null
			},
			get latencyMs() {
				return latency()
			},
		}
	}

	/** Keeps a ping going during a match so the HUD can show latency. */
	private tick(dtMs: number): void {
		this.sincePing += dtMs
		if (this.sincePing < PING_EVERY_MS) return
		this.sincePing = 0
		this.pingSentAt = performance.now()
		this.send({ t: 'ping' })
	}
}
