import { DurableObject } from 'cloudflare:workers'
import { encode, normalizeCode, parseClientMsg } from '../src/net/protocol'
import type { ErrorReason, ServerMsg, Slot } from '../src/net/protocol'
import {
	RECONNECT_GRACE_MS,
	RoomLogic,
	type Effect,
	type RoomSnapshot,
} from '../src/net/roomLogic'

export interface Env {
	ROOM: DurableObjectNamespace<Room>
	ASSETS: Fetcher
}

/** Per-socket state that survives hibernation. */
interface Attachment {
	slot: Slot
}

/** A room nobody is connected to is deleted after this long. */
const ABANDONED_MS = 60 * 60 * 1000

/** Per-socket ceiling. Real play is ~10 messages/sec; this only stops abuse. */
const MAX_MSGS_PER_SEC = 60

/** Messages that change nothing the server remembers. */
const TRANSIENT = new Set(['typing', 'send', 'life', 'ping'])

function randomUint32(): number {
	return crypto.getRandomValues(new Uint32Array(1))[0]
}

/**
 * One match room.
 *
 * A relay, not a game server: it seats two players, starts the match with a
 * shared seed, forwards what one player does to the other, and names a winner.
 * It runs no game loop, so an idle room costs nothing.
 *
 * Uses the WebSocket Hibernation API, so the object can be evicted between
 * messages. Everything that matters is rebuilt from storage and from each
 * socket's attachment. SQLite-backed storage is what keeps this on the free
 * plan.
 */
export class Room extends DurableObject<Env> {
	private logic: RoomLogic | null = null
	/** In-memory only: losing it on hibernation just resets the window. */
	private readonly rate = new WeakMap<WebSocket, { sec: number; n: number }>()

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		ctx.blockConcurrencyWhile(async () => {
			const snap = await ctx.storage.get<RoomSnapshot>('room')
			if (snap) this.logic = RoomLogic.restore(snap, randomUint32)
		})
	}

	override async fetch(request: Request): Promise<Response> {
		if (request.headers.get('Upgrade') !== 'websocket') {
			return new Response('Expected a WebSocket', { status: 426 })
		}
		const code = normalizeCode(
			new URL(request.url).searchParams.get('code') ?? '',
		)
		if (!code) return new Response('Bad room code', { status: 400 })

		// Created on first contact, persisted on the first real change.
		if (!this.logic) this.logic = new RoomLogic(code, randomUint32)

		const pair = new WebSocketPair()
		this.ctx.acceptWebSocket(pair[1])
		return new Response(null, { status: 101, webSocket: pair[0] })
	}

	override async webSocketMessage(
		ws: WebSocket,
		data: string | ArrayBuffer,
	): Promise<void> {
		if (typeof data !== 'string' || this.limited(ws)) return
		const logic = this.logic
		if (!logic) {
			ws.close(1011, 'room unavailable')
			return
		}

		const msg = parseClientMsg(data)
		if (!msg) return this.error(ws, 'bad_message')

		const att = ws.deserializeAttachment() as Attachment | null

		if (msg.t === 'join') {
			if (att) return this.error(ws, 'bad_message')
			const res = logic.join(msg.token, msg.name)
			if (res.slot === null) {
				this.error(ws, res.reason)
				ws.close(1008, res.reason)
				return
			}
			// A reconnect from a new tab replaces the old socket for that seat.
			for (const old of this.ctx.getWebSockets()) {
				if (old !== ws && this.slotOf(old) === res.slot) {
					old.close(1000, 'replaced')
				}
			}
			ws.serializeAttachment({ slot: res.slot } satisfies Attachment)
			this.dispatch(res.effects)
			await this.persist()
			return
		}

		if (!att) return this.error(ws, 'not_joined')
		const res = logic.handle(att.slot, msg)
		if (typeof res === 'string') return this.error(ws, res)
		this.dispatch(res)
		if (!TRANSIENT.has(msg.t)) await this.persist()
	}

	override async webSocketClose(ws: WebSocket): Promise<void> {
		await this.dropped(ws)
	}

	override async webSocketError(ws: WebSocket): Promise<void> {
		await this.dropped(ws)
	}

	override async alarm(): Promise<void> {
		const logic = this.logic
		if (!logic) return
		if (logic.inMatch) {
			for (const slot of logic.disconnectedSlots()) {
				this.dispatch(logic.forfeit(slot))
			}
			await this.persist()
		}
		if (!logic.anyConnected) await this.reset()
	}

	// ---------------------------------------------------------------- helpers

	private async dropped(ws: WebSocket): Promise<void> {
		const logic = this.logic
		const slot = this.slotOf(ws)
		if (!logic || slot === null) return
		// A replaced socket closing must not evict the seat's new owner.
		const stillHere = this.ctx
			.getWebSockets()
			.some(
				(s) =>
					s !== ws &&
					s.readyState === WebSocket.OPEN &&
					this.slotOf(s) === slot,
			)
		if (stillHere) return

		this.dispatch(logic.leave(slot))
		if (logic.inMatch) {
			await this.persist()
			await this.ctx.storage.setAlarm(Date.now() + RECONNECT_GRACE_MS)
		} else if (logic.isEmpty) {
			await this.reset()
		} else {
			await this.persist()
			if (!logic.anyConnected) {
				await this.ctx.storage.setAlarm(Date.now() + ABANDONED_MS)
			}
		}
	}

	private slotOf(ws: WebSocket): Slot | null {
		return (ws.deserializeAttachment() as Attachment | null)?.slot ?? null
	}

	private limited(ws: WebSocket): boolean {
		const sec = Math.floor(Date.now() / 1000)
		const r = this.rate.get(ws)
		if (!r || r.sec !== sec) {
			this.rate.set(ws, { sec, n: 1 })
			return false
		}
		r.n++
		return r.n > MAX_MSGS_PER_SEC
	}

	private dispatch(effects: Effect[]): void {
		if (effects.length === 0) return
		const sockets = this.ctx.getWebSockets()
		for (const { to, msg } of effects) {
			const payload = encode(msg)
			for (const s of sockets) {
				const slot = this.slotOf(s)
				if (slot === null) continue
				if (to === 'all' || to === slot) this.safeSend(s, payload)
			}
		}
	}

	private error(ws: WebSocket, reason: ErrorReason): void {
		const msg: ServerMsg = { t: 'error', reason }
		this.safeSend(ws, encode(msg))
	}

	private safeSend(ws: WebSocket, payload: string): void {
		try {
			ws.send(payload)
		} catch {
			// The socket closed under us; its close handler cleans up.
		}
	}

	private async persist(): Promise<void> {
		if (this.logic)
			await this.ctx.storage.put('room', this.logic.snapshot())
	}

	private async reset(): Promise<void> {
		this.logic = null
		await this.ctx.storage.deleteAlarm()
		await this.ctx.storage.deleteAll()
	}
}
