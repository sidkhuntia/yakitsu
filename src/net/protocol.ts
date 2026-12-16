/**
 * Wire protocol shared by the browser and the room server.
 *
 * Phaser-free and Workers-free: both sides import it, and it is unit-tested in
 * plain Node. Everything from the network is untrusted, so inbound messages go
 * through `parseClientMsg` rather than being cast.
 */

import type { DifficultyId } from '../systems/tuning'
import type { SendKind } from '../systems/versus/sendRules'

export type Slot = 0 | 1

export const DIFFICULTY_IDS: readonly DifficultyId[] = [
	'easy',
	'medium',
	'hard',
	'i-am-god',
]

const SEND_KINDS: readonly SendKind[] = ['swarm', 'shield', 'scramble']

export const MAX_NAME_LEN = 16
export const MAX_WORD_LEN = 32

// ---------------------------------------------------------------- room codes

const CODE_WORDS = [
	'KRAKEN',
	'EMBER',
	'LANTERN',
	'RAVEN',
	'COMET',
	'THORN',
	'GLACIER',
	'FALCON',
	'MAPLE',
	'ORBIT',
	'PEBBLE',
	'QUARTZ',
	'RIVER',
	'SABLE',
	'TIDAL',
	'VIPER',
	'WILLOW',
	'ZEPHYR',
	'BRAMBLE',
	'CINDER',
	'DUSK',
	'FJORD',
	'GROVE',
	'HARBOR',
	'IVORY',
	'JASPER',
	'LOTUS',
	'MARROW',
	'NEBULA',
	'OTTER',
	'PRISM',
	'RUNE',
] as const

/** No 0/O or 1/I, so a code read aloud survives being retyped. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_RE = /^[A-Z]{3,8}-[A-HJ-NP-Z2-9]{4}$/

/** `rng` is injected so tests are deterministic; pass crypto-backed in prod. */
export function makeRoomCode(rng: () => number): string {
	const word = CODE_WORDS[Math.floor(rng() * CODE_WORDS.length)]
	let tail = ''
	for (let i = 0; i < 4; i++) {
		tail += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length)]
	}
	return `${word}-${tail}`
}

/** Uppercase, trim, and reject anything that is not a well-formed code. */
export function normalizeCode(input: string): string | null {
	const code = input.trim().toUpperCase()
	return CODE_RE.test(code) ? code : null
}

// ------------------------------------------------------------------- shapes

export interface PlayerInfo {
	slot: Slot
	name: string
	ready: boolean
	connected: boolean
}

export interface RoomView {
	code: string
	phase: 'lobby' | 'playing'
	difficulty: DifficultyId
	/** When on, each player's own assist setting slows their monsters. */
	handicap: boolean
	host: Slot
	/** Indexed by slot; null = empty seat. */
	players: [PlayerInfo | null, PlayerInfo | null]
	matchId: number
}

/** Things one player does that the other needs to see. */
export type PeerMsg =
	| { t: 'typing'; word: string; caret: number; lane: number }
	| { t: 'send'; kind: SendKind }
	| { t: 'life'; lives: number }

export type ClientMsg =
	| { t: 'join'; token: string; name: string }
	| { t: 'ready'; ready: boolean }
	| { t: 'config'; difficulty?: DifficultyId; handicap?: boolean }
	| { t: 'start' }
	| { t: 'dead' }
	| { t: 'ping' }
	| PeerMsg

export type ServerMsg =
	| { t: 'welcome'; you: Slot; room: RoomView }
	| { t: 'room'; room: RoomView }
	| {
			t: 'start'
			seed: number
			difficulty: DifficultyId
			handicap: boolean
			countdownMs: number
			matchId: number
	  }
	| { t: 'peer'; from: Slot; m: PeerMsg }
	| { t: 'over'; winner: Slot; reason: 'dead' | 'forfeit' }
	| { t: 'pong' }
	| { t: 'error'; reason: ErrorReason }

export type ErrorReason =
	| 'bad_message'
	| 'not_joined'
	| 'room_full'
	| 'match_in_progress'
	| 'not_host'
	| 'not_ready'
	| 'wrong_phase'

// ------------------------------------------------------------------ parsing

function isObj(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null
}

function cleanName(v: unknown): string {
	const raw = typeof v === 'string' ? v : ''
	// Printable only, collapsed spaces; names are shown to a friend, not parsed.
	const name = raw
		.replace(/[^\p{L}\p{N} _.-]/gu, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_NAME_LEN)
	return name || 'Player'
}

function isInt(v: unknown, min: number, max: number): v is number {
	return Number.isInteger(v) && (v as number) >= min && (v as number) <= max
}

/** Returns null for anything malformed. Never throws. */
export function parseClientMsg(raw: unknown): ClientMsg | null {
	let v: unknown = raw
	if (typeof raw === 'string') {
		if (raw.length > 512) return null
		try {
			v = JSON.parse(raw)
		} catch {
			return null
		}
	}
	if (!isObj(v) || typeof v.t !== 'string') return null

	switch (v.t) {
		case 'join': {
			if (typeof v.token !== 'string') return null
			if (v.token.length < 8 || v.token.length > 64) return null
			return { t: 'join', token: v.token, name: cleanName(v.name) }
		}
		case 'ready':
			return typeof v.ready === 'boolean'
				? { t: 'ready', ready: v.ready }
				: null
		case 'config': {
			const hasD = v.difficulty !== undefined
			const hasH = v.handicap !== undefined
			if (!hasD && !hasH) return null
			if (
				hasD &&
				!DIFFICULTY_IDS.includes(v.difficulty as DifficultyId)
			) {
				return null
			}
			if (hasH && typeof v.handicap !== 'boolean') return null
			return {
				t: 'config',
				...(hasD ? { difficulty: v.difficulty as DifficultyId } : {}),
				...(hasH ? { handicap: v.handicap as boolean } : {}),
			}
		}
		case 'start':
		case 'dead':
		case 'ping':
			return { t: v.t }
		case 'typing': {
			if (typeof v.word !== 'string' || v.word.length > MAX_WORD_LEN) {
				return null
			}
			if (!isInt(v.caret, 0, MAX_WORD_LEN)) return null
			if (!isInt(v.lane, -1, 7)) return null
			return {
				t: 'typing',
				word: v.word.toUpperCase().replace(/[^A-Z]/g, ''),
				caret: v.caret,
				lane: v.lane,
			}
		}
		case 'send':
			return SEND_KINDS.includes(v.kind as SendKind)
				? { t: 'send', kind: v.kind as SendKind }
				: null
		case 'life':
			return isInt(v.lives, 0, 9) ? { t: 'life', lives: v.lives } : null
		default:
			return null
	}
}

export function encode(msg: ServerMsg | ClientMsg): string {
	return JSON.stringify(msg)
}
