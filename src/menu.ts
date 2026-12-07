import {
	clearHighscores,
	loadData,
	updateSettings,
	type Settings,
} from './systems/persistence'
import type { DifficultyId } from './systems/tuning'
import { paintPanorama } from './systems/scenery/paint'
import { stripDataUrl } from './systems/sprites'

/**
 * HTML shell controller: the landing menu, the modals, and the bridge events
 * into the Phaser game.
 *
 * This used to live as an untyped 250-line inline <script> in index.html with
 * three "TODO: implement" toggles that did nothing. It is here now so it is
 * type-checked, lint-checked, and shares one persistence module with the game.
 */

const SAVE_KEY = 'yatiksu-save-v1'

function el<T extends HTMLElement>(id: string): T | null {
	return document.getElementById(id) as T | null
}

function setHidden(id: string, hidden: boolean): void {
	el(id)?.classList.toggle('hidden', hidden)
}

/** Reads the save blob defensively; the menu must never throw. */
function readSave(): ReturnType<typeof loadData> {
	return loadData()
}

export function initMenu(): void {
	const landing = el('landing-screen')
	const gameScreen = el('game-screen')
	if (!landing || !gameScreen) return

	// Both screens start with the game hidden via CSS; make it explicit.
	setHidden('game-screen', true)

	paintWorld()
	paintLife()

	const howToModal = el('how-to-play-modal')
	const settingsModal = el('settings-modal')
	const allModals = [howToModal, settingsModal].filter(
		(m): m is HTMLElement => m !== null,
	)

	// --- modal plumbing ----------------------------------------------------
	let openModal: HTMLElement | null = null

	function closeModal(modal: HTMLElement | null): void {
		if (!modal) return
		modal.classList.remove('active')
		if (openModal === modal) openModal = null
		if (!allModals.some((m) => m.classList.contains('active'))) {
			document.body.style.overflow = ''
		}
	}

	function showModal(modal: HTMLElement | null): void {
		if (!modal) return
		allModals.forEach(
			(m) => m.classList.contains('active') && closeModal(m),
		)
		modal.classList.add('active')
		openModal = modal
		document.body.style.overflow = 'hidden'
		// Move focus into the dialog so keyboard and screen-reader users land
		// in the right place instead of staying on the button behind it.
		modal.querySelector<HTMLElement>('button')?.focus()
	}

	function closeAllModals(): void {
		allModals.forEach(closeModal)
	}

	document.addEventListener('click', (e) => {
		const target = e.target as HTMLElement
		const modalId =
			target.dataset.modal ??
			target.closest<HTMLElement>('[data-modal]')?.dataset.modal
		if (modalId) {
			closeModal(el(modalId))
			return
		}
		if (
			allModals.includes(target) &&
			!target.querySelector('.modal-content')?.contains(e.target as Node)
		) {
			closeModal(target)
		}
	})

	// --- records -----------------------------------------------------------
	function renderRecords(): void {
		const data = readSave()
		const best = el('endless-best')
		if (best) best.textContent = String(data.endless.best).padStart(6, '0')
		const duel = el('duel-record')
		const { wins, losses } = data.duels
		if (duel)
			duel.textContent =
				wins + losses > 0
					? `${wins} won · ${losses} lost`
					: 'Share a room code'
	}

	// --- settings ----------------------------------------------------------
	const soundToggle = el<HTMLElement>('sound-toggle')
	const musicToggle = el<HTMLElement>('music-toggle')
	const shakeToggle = el<HTMLElement>('shake-toggle')
	const fullscreenToggle = el<HTMLElement>('fullscreen-toggle')

	function paintToggles(): void {
		const s: Settings = readSave().settings
		soundToggle?.classList.toggle('active', !s.muted)
		musicToggle?.classList.toggle('active', s.musicVolume > 0)
		shakeToggle?.classList.toggle('active', s.screenShake)
		fullscreenToggle?.classList.toggle('active', s.fullscreen)
		soundToggle?.setAttribute('aria-pressed', String(!s.muted))
		musicToggle?.setAttribute('aria-pressed', String(s.musicVolume > 0))
		shakeToggle?.setAttribute('aria-pressed', String(s.screenShake))
		fullscreenToggle?.setAttribute('aria-pressed', String(s.fullscreen))
	}

	function bindToggle(
		node: HTMLElement | null,
		apply: (current: Settings) => Partial<Settings>,
	): void {
		node?.addEventListener('click', () => {
			updateSettings(apply(readSave().settings))
			paintToggles()
			window.dispatchEvent(new CustomEvent('settingsChanged'))
		})
	}

	bindToggle(soundToggle, (s) => ({ muted: !s.muted }))
	bindToggle(musicToggle, (s) => ({
		musicVolume: s.musicVolume > 0 ? 0 : 0.35,
	}))
	bindToggle(shakeToggle, (s) => ({ screenShake: !s.screenShake }))
	bindToggle(fullscreenToggle, (s) => ({ fullscreen: !s.fullscreen }))

	el('reset-data-btn')?.addEventListener('click', () => {
		if (
			!confirm(
				'Delete all scores and reset settings? This cannot be undone.',
			)
		) {
			return
		}
		// clearHighscores preserves settings; the old handler called
		// localStorage.clear() and wiped the player's preferences too.
		clearHighscores()
		renderRecords()
		paintToggles()
		window.dispatchEvent(new CustomEvent('settingsChanged'))
	})

	// --- modes -------------------------------------------------------------
	let botDifficulty: DifficultyId = 'medium'
	const start = (mode: 'endless' | 'bot'): void => {
		closeAllModals()
		window.dispatchEvent(
			new CustomEvent('startGame', {
				detail: { mode, difficulty: botDifficulty },
			}),
		)
	}
	el('endless-btn')?.addEventListener('click', () => start('endless'))
	const botCard = el('bot-card')
	botCard?.addEventListener('click', (e) => {
		const chip = (e.target as HTMLElement).closest<HTMLElement>('.chip')
		if (chip) {
			botDifficulty =
				(chip.dataset.difficulty as DifficultyId) ?? 'medium'
			botCard
				.querySelectorAll('.chip')
				.forEach((c) => c.classList.toggle('active', c === chip))
		}
		start('bot')
	})
	botCard?.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault()
			start('bot')
		}
	})

	el('how-to-play-btn')?.addEventListener('click', () =>
		showModal(howToModal),
	)
	el('settings-btn')?.addEventListener('click', () =>
		showModal(settingsModal),
	)

	el('back-to-menu-btn')?.addEventListener('click', () => {
		closeAllModals()
		window.dispatchEvent(new CustomEvent('returnToMenu'))
	})

	document.addEventListener('keydown', (e) => {
		// In-game, the keyboard belongs to Phaser. Only the landing menu acts here.
		if (landing.classList.contains('hidden')) return
		if (e.key === 'Escape' && openModal) {
			closeModal(openModal)
			e.preventDefault()
			return
		}
		if (openModal || e.target instanceof HTMLInputElement) return
		const card = document.querySelector<HTMLElement>(
			`.mode-card[data-key="${e.key}"]`,
		)
		if (card) {
			e.preventDefault()
			card.click()
		}
	})

	renderRecords()
	paintToggles()
	// Refresh when a run ends, so the menu shows the score you just earned.
	window.addEventListener('returnToMenu', () => {
		closeAllModals()
		renderRecords()
		paintToggles()
	})
}

/** Point a CSS sprite at a baked strip. */
function useStrip(node: HTMLElement, key: string): void {
	const s = stripDataUrl(key, MENU_SPRITE_SCALE)
	node.style.setProperty('--sheet', `url(${s.url})`)
	node.style.setProperty('--fw', `${s.frameW}px`)
	node.style.setProperty('--fh', `${s.frameH}px`)
	node.style.setProperty('--frames', String(s.frames))
	node.style.setProperty('--dur', `${s.frames / s.fps}s`)
}

const MENU_SPRITE_SCALE = 4
const MENU_CHASERS = ['oni', 'kasa', 'kappa', 'bakeneko', 'tanuki', 'samurai']

/** The hero runs on the menu; a different yokai chases on every pass. */
function paintLife(): void {
	const hero = document.querySelector<HTMLElement>('.hero-run')
	const yokai = document.querySelector<HTMLElement>('.yokai-run')
	if (hero) useStrip(hero, 'hero_run')
	if (!yokai) return
	let n = 0
	useStrip(yokai, `${MENU_CHASERS[0]}_run`)
	yokai.addEventListener('animationiteration', (e) => {
		if (e.animationName !== 'chase') return
		n = (n + 1) % MENU_CHASERS.length
		useStrip(yokai, `${MENU_CHASERS[n]}_run`)
	})
}

/** Paint the shrine panorama behind the menus, once. */
function paintWorld(): void {
	const node = el<HTMLCanvasElement>('world')
	if (!node) return
	const art = paintPanorama()
	node.width = art.width
	node.height = art.height
	node.getContext('2d')?.drawImage(art, 0, 0)
}

export { SAVE_KEY }
