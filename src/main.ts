import Phaser from 'phaser'
import Boot from './scenes/Boot'
import Horde from './scenes/Horde'
import { BotLink } from './net/botLink'
import type { MatchConfig } from './net/link'
import { DIFFICULTIES, type DifficultyId } from './systems/tuning'
import { initMenu } from './menu'
import { initLobby, type StartOnlineDetail } from './lobby'
import './style.css'

const GAME_WIDTH = 1280
const GAME_HEIGHT = 720

const config: Phaser.Types.Core.GameConfig = {
	type: Phaser.AUTO,
	parent: 'app',
	width: GAME_WIDTH,
	height: GAME_HEIGHT,
	backgroundColor: '#0a0f16',
	pixelArt: true,
	roundPixels: true,
	// FIT keeps the playfield fully visible on any window size. The old build
	// used a fixed canvas, so the game overflowed on laptops and looked tiny on
	// large displays.
	scale: {
		mode: Phaser.Scale.FIT,
		autoCenter: Phaser.Scale.CENTER_BOTH,
	},
	scene: [Boot, Horde],
}

const game = new Phaser.Game(config)

/**
 * A run can be requested before Boot has finished preloading. Queue the request
 * rather than starting Play against a half-loaded cache, which produced
 * missing-texture and missing-audio failures on a fast click.
 */
let assetsReady = false
type Mode = 'endless' | 'bot'
let pendingRun: { difficulty: string; mode: Mode } | null = null
let lastRun: { difficulty: string; mode: Mode } = {
	difficulty: 'medium',
	mode: 'endless',
}

// Registered synchronously after the Game is constructed, so it is always in
// place before Boot reaches create().
game.events.on('yk-assets-ready', () => {
	assetsReady = true
	if (pendingRun) {
		const r = pendingRun
		pendingRun = null
		startRun(r.difficulty, r.mode)
	}
})

/**
 * Hide/show the two HTML screens with a single, consistent class.
 *
 * The canvas lives inside the game screen, which starts `display: none`, so
 * Phaser measures a 0x0 parent at construction and scales the canvas to
 * nothing. Unhiding has to be followed by a re-measure on the next frame,
 * once the browser has actually laid the parent out.
 */
function setScreen(
	id: 'landing-screen' | 'game-screen',
	visible: boolean,
): void {
	const node = document.getElementById(id)
	if (!node) return
	node.classList.toggle('hidden', !visible)
	if (id !== 'game-screen') return

	// The landing screen is a full viewport tall, so the document is scrolled
	// when a run starts. Without this reset the player lands mid-page with the
	// canvas below the fold and has to scroll to find the game.
	if (visible) window.scrollTo({ top: 0, behavior: 'instant' })

	const rescaleNow = () => rescale()
	// One synchronous pass in case layout is already current, plus frame-based
	// passes for the case where the class change has not been painted yet.
	rescaleNow()
	requestAnimationFrame(rescaleNow)
	requestAnimationFrame(() => {
		rescaleNow()
		// Belt and braces: never leave the player with a zero-pixel canvas.
		if (game.scale.parentSize.width === 0) {
			game.scale.setParentSize(GAME_WIDTH, GAME_HEIGHT)
			game.scale.refresh()
		}
	})
}

/** Words a practice bot draws from: the 4-8 letter tiers, upper case. */
function botWords(): string[] {
	const t = window.THESAURUS
	if (!t) return []
	return [...(t.small ?? []), ...(t.medium ?? [])].map((w) => w.toUpperCase())
}

/** Config for an endless run or a practice duel against the bot. */
function buildMatch(difficulty: string, mode: Mode): MatchConfig {
	const id = (
		difficulty in DIFFICULTIES ? difficulty : 'medium'
	) as DifficultyId
	const seed = (Math.random() * 0xffffffff) >>> 0
	const versus = mode === 'bot'
	return {
		mode: versus ? 'versus' : 'solo',
		seed,
		difficulty: id,
		playerIndex: 0,
		opponentName: 'Bot',
		countdownMs: versus ? 3000 : 1200,
		link: versus
			? new BotLink({
					// Slower than the difficulty's gate pace so practice is winnable.
					wpm: Math.round(
						(60000 / DIFFICULTIES[id].msPerChar / 5) * 0.85,
					),
					lives: DIFFICULTIES[id].lives,
					words: botWords(),
					seed: seed ^ 0x5bd1e995,
					leakChance: 0.22,
				})
			: null,
	}
}

/** Start (or restart) the battlefield with a match config. */
function startHorde(match: MatchConfig): void {
	game.registry.set('match', match)
	const scene = game.scene.getScene('Horde')
	if (scene?.scene.isActive()) scene.scene.restart()
	else game.scene.start('Horde')
}

/** Boot a run, always from a clean scene and a fresh deal. */
function startRun(difficulty: string, mode: Mode = 'endless'): void {
	lastRun = { difficulty, mode }
	startHorde(buildMatch(difficulty, mode))
}

function getCanvas(): HTMLCanvasElement | null {
	return document.querySelector('#app canvas')
}

function setFullscreenLabel(text: string): void {
	const label = document.querySelector('#fullscreen-btn .fullscreen-label')
	if (label) label.textContent = text
}

async function toggleFullscreen(): Promise<void> {
	const canvas = getCanvas()
	if (!canvas) return
	try {
		if (!document.fullscreenElement) {
			await canvas.requestFullscreen()
			game.scale.refresh()
		} else {
			await document.exitFullscreen()
		}
	} catch (err) {
		console.warn('Fullscreen unavailable:', err)
	}
}

function syncFullscreenChrome(): void {
	const active = Boolean(document.fullscreenElement)
	getCanvas()?.classList.toggle('fullscreen-canvas', active)
	setFullscreenLabel(active ? 'Exit Fullscreen' : 'Fullscreen')
	rescale()
}

/**
 * Size the canvas to the space the page chrome leaves over, and hand that
 * number to Phaser.
 *
 * The canvas is a fixed 1280x720. Rather than letting flex decide its size
 * (which measures mid-layout and can feed the canvas its own dimensions back,
 * making it grow on every pass) the available box is computed explicitly from
 * the viewport minus the header, hint bar and container chrome. The scale is
 * clamped to 1 so the game never upscales past its native resolution, which
 * would only blur the pixel art.
 */
function rescale(): void {
	const app = document.getElementById('app')
	const container = document.querySelector<HTMLElement>('.game-container')
	if (!app || !container) return

	const screen = document.getElementById('game-screen')
	if (screen?.classList.contains('hidden')) return

	const styles = getComputedStyle(container)
	const chromeX =
		parseFloat(styles.borderLeftWidth) +
		parseFloat(styles.borderRightWidth) +
		parseFloat(styles.paddingLeft) +
		parseFloat(styles.paddingRight)
	const chromeY =
		parseFloat(styles.borderTopWidth) +
		parseFloat(styles.borderBottomWidth) +
		parseFloat(styles.paddingTop) +
		parseFloat(styles.paddingBottom)

	// Everything in the column above the canvas: header + hint bar + gaps.
	const siblings = Array.from(container.parentElement?.children ?? []).filter(
		(el): el is HTMLElement =>
			el instanceof HTMLElement && el !== container,
	)
	const aboveH = siblings.reduce((sum, el) => {
		const r = el.getBoundingClientRect()
		return sum + r.height
	}, 0)
	const marginH = siblings.reduce(
		(sum, el) => sum + parseFloat(getComputedStyle(el).marginBottom || '0'),
		0,
	)

	const screenStyles = screen ? getComputedStyle(screen) : null
	const padY = screenStyles
		? parseFloat(screenStyles.paddingTop) +
			parseFloat(screenStyles.paddingBottom)
		: 0
	const padX = screenStyles
		? parseFloat(screenStyles.paddingLeft) +
			parseFloat(screenStyles.paddingRight)
		: 0

	const availW = window.innerWidth - padX - chromeX
	const availH = window.innerHeight - padY - chromeY - aboveH - marginH
	if (availW <= 0 || availH <= 0) return

	const scale = Math.min(availW / GAME_WIDTH, availH / GAME_HEIGHT, 1)

	// Give the canvas an explicit box, then tell Phaser that size.
	const w = Math.floor(GAME_WIDTH * scale)
	const h = Math.floor(GAME_HEIGHT * scale)
	app.style.width = `${w}px`
	app.style.height = `${h}px`
	game.scale.setParentSize(w, h)
	game.scale.refresh()
}

/** Start a live match from the lobby. The room client stays alive for a rematch. */
function startOnlineRun(d: StartOnlineDetail): void {
	startHorde({
		mode: 'versus',
		seed: d.start.seed,
		difficulty: d.start.difficulty,
		playerIndex: d.client.slot ?? 0,
		opponentName: d.opponentName,
		countdownMs: d.start.countdownMs,
		link: d.client.matchLink(),
		handicap: d.start.handicap,
		online: true,
	})
}

/**
 * Paint the menu, then lift the splash from index.html. The splash loader
 * appends this module after the page has parsed, so DOMContentLoaded has
 * already fired by now and the code runs straight away instead.
 */
async function showMenu(): Promise<void> {
	const splash = window.__ykSplash
	splash?.phase('Painting the shrine', 0.93)
	// One frame so the label paints before sprite baking holds the thread.
	await new Promise((r) => requestAnimationFrame(r))
	initMenu()
	initLobby()
	const fonts = Promise.all(
		['700 16px Silkscreen', '16px Silkscreen', '16px "Jersey 10"'].map(
			(f) => document.fonts.load(f),
		),
	)
	// A stalled font is not worth a stuck screen; the menu falls back.
	await Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).catch(
		() => {},
	)
	requestAnimationFrame(() => splash?.done())
}

function wireApp(): void {
	// Keep the canvas fitted to the window. Debounced: resize fires in bursts
	// while dragging, and every pass does a forced layout read.
	let resizeTimer = 0
	const scheduleRescale = (): void => {
		window.clearTimeout(resizeTimer)
		resizeTimer = window.setTimeout(rescale, 80)
	}
	window.addEventListener('resize', scheduleRescale)
	// Mobile browsers change the viewport height when the URL bar hides.
	window.addEventListener('orientationchange', scheduleRescale)

	document
		.getElementById('fullscreen-btn')
		?.addEventListener('click', () => void toggleFullscreen())
	document.addEventListener('fullscreenchange', syncFullscreenChrome)

	// The inline menu script in index.html dispatches these once the player has
	// chosen a difficulty.
	window.addEventListener('startGame', (e) => {
		const detail = (e as CustomEvent<{ difficulty?: string; mode?: Mode }>)
			.detail
		const difficulty = detail?.difficulty ?? 'medium'
		const mode: Mode = detail?.mode === 'bot' ? 'bot' : 'endless'

		setScreen('landing-screen', false)
		setScreen('game-screen', true)

		if (!assetsReady) {
			pendingRun = { difficulty, mode }
			return
		}
		startRun(difficulty, mode)
	})

	// "Play again" from a horde or practice results screen.
	window.addEventListener('hordeRematch', () =>
		startRun(lastRun.difficulty, lastRun.mode),
	)

	window.addEventListener('startOnline', (e) => {
		const d = (e as CustomEvent<StartOnlineDetail>).detail
		setScreen('landing-screen', false)
		setScreen('game-screen', true)
		if (!assetsReady) {
			// Boot is still loading; start once it finishes.
			game.events.once('yk-assets-ready', () => startOnlineRun(d))
			return
		}
		startOnlineRun(d)
	})

	// Results screen -> the room's lobby. The lobby screen shows itself.
	window.addEventListener('onlineLobby', () => {
		const s = game.scene.getScene('Horde')
		if (s?.scene.isActive()) game.scene.stop('Horde')
		setScreen('game-screen', false)
	})

	window.addEventListener('returnToMenu', () => {
		if (document.fullscreenElement)
			void document.exitFullscreen().catch(() => {})

		if (game.scene.getScene('Horde')?.scene.isActive())
			game.scene.stop('Horde')

		pendingRun = null
		setScreen('game-screen', false)
		setScreen('landing-screen', true)
	})

	// Alt-tabbing away and coming back to a dead avatar is never fair.
	window.addEventListener('blur', () => {
		if (game.scene.getScene('Horde')?.scene.isActive())
			game.events.emit('yk-autopause')
	})
}

wireApp()
void showMenu()
