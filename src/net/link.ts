import type { DifficultyId } from '../systems/tuning'
import type { PeerMsg, Slot } from './protocol'

/**
 * Everything the match scene knows about "the other side".
 *
 * The scene only talks to this interface, so it neither knows nor cares
 * whether the opponent is a friend over a WebSocket or a practice bot. That is
 * also what lets the whole scene be played and checked without a server.
 */
export interface MatchLink {
	/** Tell the opponent what you did. */
	send(m: PeerMsg): void
	/** You ran out of lives. */
	reportDead(): void
	/** Called every frame. A bot uses it as its clock; a socket ignores it. */
	update(dtMs: number): void
	onPeer(cb: (m: PeerMsg) => void): void
	onOver(cb: (youWon: boolean, reason: 'dead' | 'forfeit') => void): void
	close(): void
	/** Round-trip time to the server, when there is one. */
	readonly latencyMs?: number
}

/** What the scene needs to start a run. Set on the game registry. */
export interface MatchConfig {
	mode: 'solo' | 'versus'
	seed: number
	difficulty: DifficultyId
	playerIndex: Slot
	opponentName: string
	countdownMs: number
	link: MatchLink | null
	/** Versus only: keep the player's own assist setting instead of forcing a level field. */
	handicap?: boolean
	/** A live room: "play again" goes back to its lobby, not straight to a new deal. */
	online?: boolean
}
