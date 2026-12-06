import {
	RoomClient,
	socketUrl,
	type StartInfo,
	type Status,
} from './net/roomClient'
import {
	makeRoomCode,
	normalizeCode,
	type ErrorReason,
	type RoomView,
} from './net/protocol'
import { DIFFICULTIES, type DifficultyId } from './systems/tuning'

/**
 * The "play a friend" screen: pick a name, make or join a room, ready up.
 *
 * It owns the RoomClient. Starting a match hands the live client to the game
 * through a `startOnline` event; coming back from the results screen re-shows
 * the same room through `onlineLobby`.
 */

export interface StartOnlineDetail {
	client: RoomClient
	start: StartInfo
	opponentName: string
}

const NAME_KEY = 'yakitsu-name'

const ERRORS: Record<ErrorReason, string> = {
	bad_message: 'Something went wrong. Try again.',
	not_joined: 'You are not in that room.',
	room_full: 'That room already has two players.',
	match_in_progress: 'That match has already started.',
	not_host: 'Only the host can do that.',
	not_ready: 'Both players need to be ready.',
	wrong_phase: 'Not possible right now.',
}

function el<T extends HTMLElement>(id: string): T {
	return document.getElementById(id) as T
}

function randomFloat(): number {
	return crypto.getRandomValues(new Uint32Array(1))[0] / 0x1_0000_0000
}

function loadName(): string {
	try {
		return localStorage.getItem(NAME_KEY) ?? ''
	} catch {
		return ''
	}
}

function saveName(name: string): void {
	try {
		localStorage.setItem(NAME_KEY, name)
	} catch {
		// Private mode: the name just will not be remembered.
	}
}

/**
 * Per-tab, per-room. A refresh reclaims your seat; a second tab is a
 * second player, which is what you want when testing against yourself.
 */
function tokenFor(code: string): string {
	const key = `yakitsu-token-${code}`
	try {
		const have = sessionStorage.getItem(key)
		if (have) return have
	} catch {
		// fall through to a fresh token
	}
	const token = crypto.randomUUID()
	try {
		sessionStorage.setItem(key, token)
	} catch {
		// A refresh will then take a new seat; acceptable.
	}
	return token
}

export function initLobby(): void {
	const landing = el('landing-screen')
	const screen = el('lobby-screen')
	if (!screen) return

	const entry = el('lobby-entry')
	const roomBox = el('lobby-room')
	const nameInput = el<HTMLInputElement>('lobby-name')
	const codeInput = el<HTMLInputElement>('lobby-code-input')
	const errorLine = el('lobby-error')
	const banner = el('lobby-banner')

	let client: RoomClient | null = null
	let view: RoomView | null = null
	let you: 0 | 1 = 0
	/** A start message can arrive twice across a reconnect; run each match once. */
	let lastMatchId = -1
	/** While a match is on screen, room updates must not pop the lobby over it. */
	let inMatch = false

	nameInput.value = loadName()

	// ---------------------------------------------------------------- screens

	function show(which: 'entry' | 'room'): void {
		landing.classList.add('hidden')
		screen.classList.remove('hidden')
		entry.classList.toggle('hidden', which !== 'entry')
		roomBox.classList.toggle('hidden', which !== 'room')
	}

	function leaveScreen(): void {
		screen.classList.add('hidden')
		landing.classList.remove('hidden')
	}

	function setError(text: string): void {
		errorLine.textContent = text
		errorLine.classList.toggle('hidden', !text)
	}

	function setBanner(status: Status): void {
		const text =
			status === 'reconnecting' || status === 'connecting'
				? 'Reconnecting…'
				: ''
		banner.textContent = text
		banner.classList.toggle('hidden', !text)
	}

	// -------------------------------------------------------------- rendering

	function player(i: 0 | 1): HTMLElement {
		const node = el(`lobby-p${i}`)
		const p = view?.players[i] ?? null
		node.className = 'lobby-player'
		node.replaceChildren()
		const name = document.createElement('span')
		name.className = 'lp-name'
		const state = document.createElement('span')
		state.className = 'lp-state'
		if (!p) {
			node.classList.add('empty')
			name.textContent = 'Waiting for a friend…'
			state.textContent = ''
		} else {
			const tags = [
				i === you ? 'you' : '',
				view?.host === i ? 'host' : '',
			]
				.filter(Boolean)
				.join(', ')
			name.textContent = tags ? `${p.name} (${tags})` : p.name
			if (!p.connected) {
				node.classList.add('away')
				state.textContent = 'RECONNECTING'
			} else if (p.ready) {
				node.classList.add('ready')
				state.textContent = 'READY'
			} else {
				state.textContent = 'NOT READY'
			}
		}
		node.append(name, state)
		return node
	}

	function render(): void {
		if (!view || !client) return
		el('lobby-code').textContent = view.code
		player(0)
		player(1)

		const host = view.host === you
		document
			.querySelectorAll<HTMLButtonElement>('.lobby-diff')
			.forEach((b) => {
				b.classList.toggle(
					'active',
					b.dataset.difficulty === view?.difficulty,
				)
				b.disabled = !host
			})
		const hc = el<HTMLButtonElement>('lobby-handicap')
		hc.classList.toggle('active', view.handicap)
		hc.setAttribute('aria-checked', String(view.handicap))
		hc.disabled = !host

		const me = view.players[you]
		const readyBtn = el<HTMLButtonElement>('lobby-ready')
		readyBtn.textContent = me?.ready ? 'Not ready' : "I'm ready"

		const both = view.players.every((p) => p && p.connected && p.ready)
		const startBtn = el<HTMLButtonElement>('lobby-start')
		startBtn.classList.toggle('hidden', !host)
		startBtn.disabled = !both

		const hint = el('lobby-hint')
		const other = view.players[you === 0 ? 1 : 0]
		hint.textContent = !other
			? 'Send your friend the link.'
			: !both
				? 'Both players press ready.'
				: host
					? 'Everyone is ready. Start when you like.'
					: 'Waiting for the host to start.'
	}

	// ------------------------------------------------------------- connection

	function connect(code: string): void {
		const name = nameInput.value.trim() || 'Player'
		saveName(name)
		setError('')
		client?.close()
		lastMatchId = -1
		inMatch = false
		client = new RoomClient(
			code,
			name,
			tokenFor(code),
			(u) => new WebSocket(u) as never,
			socketUrl(code, location),
			{
				status: (s) => {
					setBanner(s)
					if (s === 'closed' && client?.code === code && !view) {
						show('entry')
						setError('Could not reach the room. Try again.')
					}
				},
				room: (r, y) => {
					view = r
					you = y
					// Rejoined a running match from a fresh page: nothing to resume.
					if (r.phase === 'playing' && !inMatch) client?.forfeit()
					if (!inMatch) show('room')
					history.replaceState(null, '', `?room=${r.code}`)
					render()
				},
				start: (info) => {
					if (info.matchId === lastMatchId || !client || !view) return
					lastMatchId = info.matchId
					inMatch = true
					const other = view.players[you === 0 ? 1 : 0]
					screen.classList.add('hidden')
					window.dispatchEvent(
						new CustomEvent<StartOnlineDetail>('startOnline', {
							detail: {
								client,
								start: info,
								opponentName: other?.name ?? 'Rival',
							},
						}),
					)
				},
				error: (reason) => {
					setError(ERRORS[reason])
					// A refused join leaves nothing to show but the entry form.
					if (
						reason === 'room_full' ||
						reason === 'match_in_progress'
					) {
						view = null
						client?.close()
						client = null
						show('entry')
					}
				},
			},
		)
		view = null
		show('room')
		el('lobby-code').textContent = code
		client.connect()
	}

	function leaveRoom(): void {
		inMatch = false
		client?.close()
		client = null
		view = null
		history.replaceState(null, '', location.pathname)
		setBanner('open')
		setError('')
		leaveScreen()
	}

	// ----------------------------------------------------------------- inputs

	el('friend-btn')?.addEventListener('click', () => {
		setError('')
		show('entry')
		nameInput.focus()
	})

	el('lobby-create').addEventListener('click', () => {
		connect(makeRoomCode(randomFloat))
	})

	function joinTyped(): void {
		const code = normalizeCode(codeInput.value)
		if (!code) {
			setError(
				'That does not look like a room code. Example: KRAKEN-7QX2',
			)
			return
		}
		connect(code)
	}
	el('lobby-join').addEventListener('click', joinTyped)
	codeInput.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') joinTyped()
	})

	el('lobby-entry-back').addEventListener('click', leaveScreen)
	el('lobby-leave').addEventListener('click', leaveRoom)

	el('lobby-copy').addEventListener('click', async () => {
		if (!view) return
		const link = `${location.origin}/?room=${view.code}`
		const btn = el('lobby-copy')
		try {
			await navigator.clipboard.writeText(link)
			btn.textContent = 'Copied!'
		} catch {
			btn.textContent = link
		}
		setTimeout(() => (btn.textContent = 'Copy invite link'), 1800)
	})

	el('lobby-ready').addEventListener('click', () => {
		if (!client || !view) return
		client.ready(!view.players[you]?.ready)
	})
	el('lobby-start').addEventListener('click', () => client?.start())
	document.querySelectorAll<HTMLElement>('.lobby-diff').forEach((b) => {
		b.addEventListener('click', () => {
			const difficulty = b.dataset.difficulty as DifficultyId
			if (difficulty in DIFFICULTIES) client?.config({ difficulty })
		})
	})
	el('lobby-handicap').addEventListener('click', () => {
		if (view) client?.config({ handicap: !view.handicap })
	})

	// Back from a finished match: the same room, same seats, ready flags reset.
	window.addEventListener('onlineLobby', () => {
		if (!client) return leaveRoom()
		inMatch = false
		show('room')
		render()
	})

	// Leaving for the main menu mid-flow drops the connection.
	window.addEventListener('returnToMenu', () => {
		if (!client) return
		leaveRoom()
	})

	// ------------------------------------------------------------- deep link

	const wanted = normalizeCode(
		new URLSearchParams(location.search).get('room') ?? '',
	)
	if (wanted) {
		codeInput.value = wanted
		show('entry')
		// With a saved name there is nothing to ask: go straight in.
		if (nameInput.value.trim()) connect(wanted)
		else nameInput.focus()
	}
}
