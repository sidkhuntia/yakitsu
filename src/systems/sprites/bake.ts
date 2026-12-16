import {
	CAST,
	OUTLINE,
	samuraiGuard,
	type CastKey,
	type CastMember,
} from './cast'
import { EMPTY, Pix, type Ramp } from './pixel'

/**
 * Bakes the cast into horizontal sprite strips: run, hit and death for every
 * member, plus the samurai's shield guard.
 */

export type Strip = 'run' | 'hit' | 'death'

export interface Sheet {
	frames: Pix[]
	fps: number
	repeat: number
}

const BAYER = [
	[0, 8, 2, 10],
	[12, 4, 14, 6],
	[3, 11, 1, 9],
	[15, 7, 13, 5],
]

const HIT_FRAMES = 3
const DEATH_FRAMES = 7

const hash = (n: number): number => {
	const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
	return x - Math.floor(x)
}

const mix = (a: number, b: number, f: number): number => {
	const ch = (s: number) =>
		Math.round(((a >> s) & 255) * (1 - f) + ((b >> s) & 255) * f)
	return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

function frame(m: CastMember, paint: (p: Pix) => void): Pix {
	const p = new Pix(m.w, m.h)
	paint(p)
	p.outline(OUTLINE)
	return m.mirror ? mirrored(p) : p
}

function mirrored(src: Pix): Pix {
	const out = new Pix(src.w, src.h)
	for (let y = 0; y < src.h; y++)
		for (let x = 0; x < src.w; x++) {
			const c = src.get(x, y)
			if (c !== EMPTY) out.set(src.w - 1 - x, y, c)
		}
	return out
}

/** Recoil away from the facing direction. */
function shifted(src: Pix, dx: number): Pix {
	return new Pix(src.w, src.h).paste(src, dx, 0)
}

/**
 * The death: a flash, then the body breaks up on an ordered-dither threshold,
 * its pixels rising and fading into the member's smoke colour while puffs
 * bloom around the feet.
 */
function dissolve(base: Pix, k: number, footY: number, smoke: Ramp): Pix {
	const f = k / (DEATH_FRAMES - 1)
	const out = new Pix(base.w, base.h)
	for (let y = 0; y < base.h; y++)
		for (let x = 0; x < base.w; x++) {
			const c = base.get(x, y)
			if (c === EMPTY) continue
			if (k === 0) {
				out.set(x, y, mix(c, 0xffffff, 0.6))
				continue
			}
			if (BAYER[y & 3][x & 3] / 16 < f * 1.15 - 0.1) continue
			const rise = Math.round(f * f * 8 * (0.4 + hash(x) * 0.9))
			out.set(x, y - rise, mix(c, smoke[1], Math.min(1, f * 1.3)))
		}
	if (k > 0) {
		const cx = base.w / 2
		for (let i = 0; i < 5; i++) {
			const px = cx + (hash(i + 3) - 0.5) * base.w * 0.6
			const py = footY - 3 - hash(i + 9) * base.h * 0.4 - f * 6
			const pr = 1 + f * 4 * (0.6 + hash(i) * 0.6)
			for (let y = Math.floor(py - pr); y <= py + pr; y++)
				for (let x = Math.floor(px - pr); x <= px + pr; x++) {
					const d = Math.hypot(x + 0.5 - px, y + 0.5 - py)
					if (d > pr) continue
					if (BAYER[y & 3][x & 3] / 16 < f * 0.9) continue
					out.set(
						x,
						y,
						d > pr - 1
							? smoke[0]
							: d < pr * 0.4
								? smoke[2]
								: smoke[1],
					)
				}
		}
	}
	return out
}

const sheets = new Map<string, Sheet>()

/** Every baked strip, keyed `<member>_<strip>`; painted once, then cached. */
export function bakeAll(): ReadonlyMap<string, Sheet> {
	if (sheets.size) return sheets
	for (const key of Object.keys(CAST) as CastKey[]) {
		const m = CAST[key]
		const run = Array.from({ length: m.runFrames }, (_, i) =>
			// Sample mid-frame so no frame lands on the legs-together pass.
			frame(m, (p) => m.draw(p, { t: (i + 0.5) / m.runFrames, hurt: 0 })),
		)
		const hurt = frame(m, (p) => m.draw(p, { t: 0, hurt: 1 }))
		const back = m.mirror ? 1 : -1
		const hit = [1, 2, 1]
			.slice(0, HIT_FRAMES)
			.map((d) => shifted(hurt, d * back))
		const death = Array.from({ length: DEATH_FRAMES }, (_, k) =>
			dissolve(hurt, k, m.footY, m.smoke),
		)
		sheets.set(`${key}_run`, { frames: run, fps: m.runFps, repeat: -1 })
		sheets.set(`${key}_hit`, { frames: hit, fps: 14, repeat: 0 })
		sheets.set(`${key}_death`, { frames: death, fps: 12, repeat: 0 })
	}
	const sam = CAST.samurai
	sheets.set('samurai_guard', {
		frames: Array.from({ length: samuraiGuard.frames }, (_, i) =>
			frame(sam, (p) => samuraiGuard.draw(p, i / samuraiGuard.frames)),
		),
		fps: samuraiGuard.fps,
		repeat: -1,
	})
	return sheets
}

/** A strip laid out left to right on one canvas, at `scale` px per art pixel. */
export function stripCanvas(sheet: Sheet, scale = 1): HTMLCanvasElement {
	const [f0] = sheet.frames
	const raw = document.createElement('canvas')
	raw.width = f0.w * sheet.frames.length
	raw.height = f0.h
	const ctx = raw.getContext('2d')!
	sheet.frames.forEach((p, i) => p.drawTo(ctx, i * f0.w, 0))
	if (scale === 1) return raw
	const big = document.createElement('canvas')
	big.width = raw.width * scale
	big.height = raw.height * scale
	const bctx = big.getContext('2d')!
	bctx.imageSmoothingEnabled = false
	bctx.drawImage(raw, 0, 0, big.width, big.height)
	return big
}
