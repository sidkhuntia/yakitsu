import { bakeAll, stripCanvas } from './systems/sprites/bake'

/**
 * The menu's attract loop: the game's core beat played out behind the cards.
 * A yokai runs at the hero, its word types itself out letter by letter (with
 * the odd typo and lunge), the hero slashes, and the yokai dies on its own
 * death strip. Then the next one comes.
 */

const SCALE = 4
const CHASERS = ['oni', 'kasa', 'kappa', 'bakeneko', 'tanuki', 'samurai']
const WORDS = [
	'FOX',
	'MOON',
	'EMBER',
	'SHRINE',
	'SPIRIT',
	'LANTERN',
	'KITSUNE',
	'BLADE',
	'TORII',
	'YOKAI',
]
const INK = '#0b1020'
const WAVE = '#64ffda'
const GOOD = '#00e676'
const BAD = '#ff5252'

const RUN_PX_S = 240
const KEY_MS = 150
const SHOVE_PX = 14
/** Typing starts this far out, plus a stretch per letter, so the kill lands close. */
const TYPE_LEAD_PX = 240
const TYPE_PER_LETTER_PX = 34
const LUNGE_MS = 220
const SLASH_MS = 240
const GAP_MS = 900

interface Strip {
	img: HTMLCanvasElement
	fw: number
	fh: number
	frames: number
	fps: number
}

type Beat = 'run' | 'strike' | 'dying' | 'gap'

interface Foe {
	key: string
	word: string
	/** Index of a letter typed wrong first, or -1. */
	typoAt: number
	x: number
	caret: number
	wrong: boolean
	nextKeyMs: number
	lungeMs: number
	beat: Beat
	beatMs: number
}

const strips = new Map<string, Strip>()

function strip(key: string): Strip {
	let s = strips.get(key)
	if (s) return s
	const sheet = bakeAll().get(key)
	if (!sheet) throw new Error(`no sprite strip ${key}`)
	const [f0] = sheet.frames
	s = {
		img: stripCanvas(sheet, 1),
		fw: f0.w,
		fh: f0.h,
		frames: sheet.frames.length,
		fps: sheet.fps,
	}
	strips.set(key, s)
	return s
}

export function initMenuStage(): void {
	const canvas = document.getElementById(
		'world-life',
	) as HTMLCanvasElement | null
	const game = document.getElementById('game-screen')
	const ctx = canvas?.getContext('2d')
	if (!canvas || !game || !ctx) return
	const still = matchMedia('(prefers-reduced-motion: reduce)')

	let w = 0
	let h = 0
	const fit = (): void => {
		const dpr = window.devicePixelRatio || 1
		w = window.innerWidth
		h = window.innerHeight
		canvas.width = Math.round(w * dpr)
		canvas.height = Math.round(h * dpr)
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		ctx.imageSmoothingEnabled = false
	}
	fit()
	window.addEventListener('resize', fit)

	let n = 0
	const nextFoe = (): Foe => {
		const word = WORDS[n % WORDS.length]
		const foe: Foe = {
			key: CHASERS[n % CHASERS.length],
			word,
			typoAt: n % 3 === 1 ? 1 + (n % (word.length - 1)) : -1,
			x: w + 80,
			caret: 0,
			wrong: false,
			nextKeyMs: 0,
			lungeMs: 0,
			beat: 'run',
			beatMs: 0,
		}
		n++
		return foe
	}

	let foe = nextFoe()
	let clock = 0
	let heroLunge = 0
	let slashMs = 0
	let last = 0
	let running = false

	/** The near lane of the panorama: where feet stand. */
	const ground = (): number => h - (h * 0.155 - 18)
	const heroX = (): number => w * 0.07

	const drawStrip = (
		s: Strip,
		frame: number,
		x: number,
		bottom: number,
	): void => {
		const f = Math.floor(frame) % s.frames
		ctx.drawImage(
			s.img,
			f * s.fw,
			0,
			s.fw,
			s.fh,
			Math.round(x),
			Math.round(bottom - s.fh * SCALE),
			s.fw * SCALE,
			s.fh * SCALE,
		)
	}

	const drawTag = (f: Foe, cx: number, top: number, alpha: number): void => {
		ctx.save()
		ctx.globalAlpha = alpha
		ctx.font = '700 22px Silkscreen, monospace'
		ctx.textBaseline = 'middle'
		const widths = [...f.word].map((c) => ctx.measureText(c).width + 2)
		const total = widths.reduce((a, b) => a + b, 0)
		const bw = total + 20
		const bx = Math.round(cx - bw / 2)
		ctx.fillStyle = INK
		ctx.fillRect(bx, top, bw, 34)
		ctx.strokeStyle = WAVE
		ctx.lineWidth = 2
		ctx.strokeRect(bx + 1, top + 1, bw - 2, 32)
		let x = bx + 10
		;[...f.word].forEach((c, i) => {
			ctx.fillStyle =
				i < f.caret ? GOOD : i === f.caret && f.wrong ? BAD : '#ffffff'
			ctx.fillText(c, x + 1, top + 18)
			if (i === f.caret && f.beat === 'run' && f.nextKeyMs > 0) {
				ctx.fillStyle = WAVE
				ctx.fillRect(x, top + 28, widths[i] - 2, 3)
			}
			x += widths[i]
		})
		ctx.restore()
	}

	const step = (dt: number): void => {
		clock += dt
		heroLunge = Math.max(0, heroLunge - dt)
		slashMs = Math.max(0, slashMs - dt)
		foe.beatMs += dt
		const hx = heroX()
		const reach = hx + 70
		if (foe.beat === 'run') {
			const surge = foe.lungeMs > 0 ? 2.4 : 1
			foe.lungeMs = Math.max(0, foe.lungeMs - dt)
			foe.x -= (RUN_PX_S * surge * dt) / 1000
			const typing =
				foe.x <
				reach + TYPE_LEAD_PX + foe.word.length * TYPE_PER_LETTER_PX
			if (typing) {
				foe.nextKeyMs -= dt
				if (foe.nextKeyMs <= 0) {
					foe.nextKeyMs = KEY_MS + (foe.wrong ? 120 : 0)
					if (foe.caret === foe.typoAt && !foe.wrong) {
						foe.wrong = true
						foe.lungeMs = 260
					} else {
						foe.wrong = false
						foe.caret++
						foe.x += SHOVE_PX
					}
				}
			}
			if (foe.caret >= foe.word.length) {
				foe.beat = 'strike'
				foe.beatMs = 0
				heroLunge = LUNGE_MS
				slashMs = SLASH_MS
			} else if (foe.x <= reach) {
				// Never reached in practice; keep the loop honest anyway.
				foe.x = reach
			}
		} else if (foe.beat === 'strike' && foe.beatMs > SLASH_MS) {
			foe.beat = 'dying'
			foe.beatMs = 0
		} else if (foe.beat === 'dying') {
			const d = strip(`${foe.key}_death`)
			if (foe.beatMs > (d.frames / d.fps) * 1000 + 120) {
				foe.beat = 'gap'
				foe.beatMs = 0
			}
		} else if (foe.beat === 'gap' && foe.beatMs > GAP_MS) {
			foe = nextFoe()
		}
	}

	const draw = (): void => {
		ctx.clearRect(0, 0, w, h)
		if (w <= 960) return
		const g = ground()
		const hero = strip('hero_run')
		const hx = heroX()
		const lunge =
			heroLunge > 0 ? Math.sin((heroLunge / LUNGE_MS) * Math.PI) : 0
		const heroDraw = hx + lunge * Math.max(0, foe.x - hx - 150)
		drawStrip(hero, (clock / 1000) * hero.fps, heroDraw, g)

		if (still.matches) return
		const fb = g - 4
		if (foe.beat === 'run') {
			const run = strip(`${foe.key}_run`)
			drawStrip(run, (clock / 1000) * run.fps, foe.x, fb)
			drawTag(
				foe,
				foe.x + (run.fw * SCALE) / 2,
				fb - run.fh * SCALE - 10,
				1,
			)
		} else if (foe.beat === 'strike') {
			const hit = strip(`${foe.key}_hit`)
			drawStrip(hit, (foe.beatMs / 1000) * hit.fps, foe.x, fb)
			const k = foe.beatMs / SLASH_MS
			drawTag(
				foe,
				foe.x + (hit.fw * SCALE) / 2,
				fb - hit.fh * SCALE - 10 - k * 14,
				1 - k,
			)
		} else if (foe.beat === 'dying') {
			const d = strip(`${foe.key}_death`)
			drawStrip(
				d,
				Math.min(d.frames - 1, (foe.beatMs / 1000) * d.fps),
				foe.x,
				fb,
			)
		}
		if (slashMs > 0) {
			const s = strip(`${foe.key}_run`)
			const cx = foe.x + (s.fw * SCALE) / 2
			const cy = fb - (s.fh * SCALE) / 2
			ctx.save()
			ctx.globalAlpha = slashMs / SLASH_MS
			ctx.lineCap = 'square'
			ctx.strokeStyle = '#ffffff'
			ctx.lineWidth = 8
			ctx.beginPath()
			ctx.moveTo(cx - 70, cy - 90)
			ctx.lineTo(cx + 60, cy + 40)
			ctx.stroke()
			ctx.strokeStyle = WAVE
			ctx.lineWidth = 3
			ctx.beginPath()
			ctx.moveTo(cx - 80, cy - 78)
			ctx.lineTo(cx + 70, cy + 52)
			ctx.stroke()
			ctx.restore()
		}
	}

	const frame = (t: number): void => {
		if (!game.classList.contains('hidden')) {
			running = false
			return
		}
		const dt = last ? Math.min(50, t - last) : 16
		last = t
		if (!still.matches) step(dt)
		draw()
		requestAnimationFrame(frame)
	}

	const start = (): void => {
		if (running) return
		running = true
		last = 0
		requestAnimationFrame(frame)
	}
	start()
	window.addEventListener('returnToMenu', start)
	window.addEventListener('onlineLobby', start)
}
