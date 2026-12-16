import { mulberry32, type Rng } from '../rng'

/**
 * The moonlit shrine, painted procedurally as pixel art.
 *
 * Everything is drawn at half resolution (640x360) with whole-pixel rects and
 * shown at 2x with nearest-neighbour scaling, so the backdrop has the same
 * chunky pixel density as the sprites. Phaser-free: the menu paints the same
 * scene onto a plain canvas.
 */

/** Screen geometry the arena and the painter agree on (1280x720 space). */
export const FIELD = {
	width: 1280,
	height: 720,
	horizon: 250,
	/** Y of each lane's ground line, far to near. */
	laneFeet: [318, 410, 506, 606] as const,
	/** Sprite scale per lane: far lanes are smaller. */
	laneScale: [0.8, 0.9, 1, 1.1] as const,
	heroX: 104,
	barrierX: 200,
	spawnX: 1215,
} as const

export const PALETTE = {
	sky: [
		'#0a0919',
		'#100d26',
		'#171236',
		'#211646',
		'#331b52',
		'#4c215a',
		'#702a61',
		'#9a3866',
	],
	moon: '#f4e8c8',
	moonShade: '#d9c89f',
	moonCrater: '#e4d4ad',
	mtnFar: '#2a1f4a',
	mtnFarRim: '#4a3a72',
	mtnMid: '#1b1535',
	mtnMidRim: '#33295a',
	trees: '#0f0c20',
	groundFar: '#15122a',
	groundNear: '#141d2c',
	grass: '#13241f',
	grassLit: '#1d3a32',
	grassTip: '#2b5a4b',
	path: '#252a45',
	pathEdge: '#323a5e',
	pathDark: '#1c2036',
	pebble: '#3c4570',
	stone: '#5b5e7a',
	stoneDark: '#3a3c55',
	stoneLit: '#8a8aa6',
	lanternLight: '#ffd27a',
	lanternCore: '#fff3c2',
	vermilion: '#c8323a',
	vermilionDark: '#7e1f2b',
} as const

export const HALF = { w: 640, h: 360 }

const BAYER4 = [
	[0, 8, 2, 10],
	[12, 4, 14, 6],
	[3, 11, 1, 9],
	[15, 7, 13, 5],
]

function canvas(
	w: number,
	h: number,
): {
	c: HTMLCanvasElement
	g: CanvasRenderingContext2D
} {
	const c = document.createElement('canvas')
	c.width = w
	c.height = h
	const g = c.getContext('2d') as CanvasRenderingContext2D
	g.imageSmoothingEnabled = false
	return { c, g }
}

function px(
	g: CanvasRenderingContext2D,
	x: number,
	y: number,
	color: string,
	w = 1,
	h = 1,
): void {
	g.fillStyle = color
	g.fillRect(Math.round(x), Math.round(y), w, h)
}

/** Ordered-dither blend between colour bands, top to bottom. */
function ditherBands(
	g: CanvasRenderingContext2D,
	w: number,
	h: number,
	bands: readonly string[],
): void {
	const seg = h / (bands.length - 1)
	for (let y = 0; y < h; y++) {
		const f = y / seg
		const i = Math.min(bands.length - 2, Math.floor(f))
		const t = f - i
		for (let x = 0; x < w; x++) {
			const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16
			g.fillStyle = t > threshold ? bands[i + 1] : bands[i]
			g.fillRect(x, y, 1, 1)
		}
	}
}

/** A seamless ridge line: integer-frequency sines repeat exactly every `w`. */
function ridge(rng: Rng, w: number, base: number, amps: number[]): number[] {
	const terms = amps.map((a, i) => ({
		a,
		k: i + 1 + Math.floor(rng() * 2),
		p: rng() * Math.PI * 2,
		sharp: rng() < 0.5,
	}))
	const out: number[] = []
	for (let x = 0; x < w; x++) {
		let y = base
		for (const t of terms) {
			const s = Math.sin((Math.PI * 2 * t.k * x) / w + t.p)
			y -= t.a * (t.sharp ? 1 - Math.abs(s) * 2 + 0.5 : s)
		}
		out.push(Math.round(y))
	}
	return out
}

// ------------------------------------------------------------------ layers

/** Sky gradient and stars, 640x125 (0..250 on screen). */
export function paintSky(seed = 7): HTMLCanvasElement {
	const w = HALF.w
	const h = FIELD.horizon / 2
	const { c, g } = canvas(w, h)
	ditherBands(g, w, h, PALETTE.sky)
	const rng = mulberry32(seed)
	for (let i = 0; i < 170; i++) {
		const x = Math.floor(rng() * w)
		const y = Math.floor(Math.pow(rng(), 1.6) * h * 0.8)
		const b = rng()
		const col = b > 0.92 ? '#ffffff' : b > 0.6 ? '#c9c3ff' : '#7d76b8'
		px(g, x, y, col)
		if (b > 0.97) {
			px(g, x - 1, y, '#8f88d0')
			px(g, x + 1, y, '#8f88d0')
			px(g, x, y - 1, '#8f88d0')
			px(g, x, y + 1, '#8f88d0')
		}
	}
	return c
}

/** The moon, with a lit limb and craters. Square canvas of side 2r+2. */
export function paintMoon(r = 22): HTMLCanvasElement {
	const size = r * 2 + 2
	const { c, g } = canvas(size, size)
	const cx = r + 1
	const cy = r + 1
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const dx = x - cx + 0.5
			const dy = y - cy + 0.5
			const d = Math.sqrt(dx * dx + dy * dy)
			if (d > r) continue
			// Shade the lower-right limb: light comes from the upper left.
			const shade = (dx * 0.6 + dy * 0.8) / r
			const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16
			const col =
				shade > 0.55 + threshold * 0.3
					? PALETTE.moonShade
					: PALETTE.moon
			px(g, x, y, col)
		}
	}
	const craters: [number, number, number][] = [
		[-7, -5, 4],
		[6, 3, 5],
		[-3, 9, 3],
		[9, -9, 2],
		[-12, 4, 2],
	]
	for (const [ox, oy, cr] of craters) {
		for (let y = -cr; y <= cr; y++) {
			for (let x = -cr; x <= cr; x++) {
				if (x * x + y * y > cr * cr) continue
				const lip = x * x + y * y > (cr - 1) * (cr - 1) && x + y < 0
				px(
					g,
					cx + ox + x,
					cy + oy + y,
					lip ? PALETTE.moonShade : PALETTE.moonCrater,
				)
			}
		}
	}
	return c
}

/** A tileable mountain range with a moonlit rim. */
export function paintMountains(
	seed: number,
	height: number,
	base: number,
	amps: number[],
	fill: string,
	rim: string,
): HTMLCanvasElement {
	const w = HALF.w
	const { c, g } = canvas(w, height)
	const line = ridge(mulberry32(seed), w, base, amps)
	for (let x = 0; x < w; x++) {
		const top = Math.max(0, line[x])
		g.fillStyle = fill
		g.fillRect(x, top, 1, height - top)
		// Rim light on slopes that face the moon (rising to the right).
		const next = line[(x + 1) % w]
		if (next < line[x] || line[(x - 1 + w) % w] > line[x]) {
			px(g, x, top, rim)
			if (next < line[x] - 1) px(g, x, top + 1, rim)
		}
	}
	return c
}

/** A pine tree line along the horizon. */
export function paintTrees(seed: number): HTMLCanvasElement {
	const w = HALF.w
	const h = 44
	const { c, g } = canvas(w, h)
	const rng = mulberry32(seed)
	g.fillStyle = PALETTE.trees
	g.fillRect(0, h - 6, w, 6)
	const drawPine = (x: number, tall: number): void => {
		for (let y = 0; y < tall; y++) {
			const half =
				Math.floor((y / tall) * (tall * 0.32)) + (y % 4 === 3 ? 1 : 0)
			for (let dx = -half; dx <= half; dx++) {
				px(g, (((x + dx) % w) + w) % w, h - tall + y, PALETTE.trees)
			}
		}
	}
	for (let x = 0; x < w; x += 5 + Math.floor(rng() * 9)) {
		drawPine(x, 14 + Math.floor(rng() * 26))
	}
	return c
}

/** A pagoda silhouette for the mid range. */
export function paintPagoda(): HTMLCanvasElement {
	const w = 46
	const h = 70
	const { c, g } = canvas(w, h)
	const col = PALETTE.mtnMid
	const cx = w / 2
	px(g, cx - 1, 0, col, 2, 8)
	let y = 8
	for (let tier = 0; tier < 4; tier++) {
		const roofW = 16 + tier * 7
		const bodyW = 8 + tier * 5
		// Upswept roof.
		px(g, cx - roofW / 2, y + 3, col, roofW, 2)
		px(g, cx - roofW / 2 - 2, y + 2, col, 2, 1)
		px(g, cx + roofW / 2, y + 2, col, 2, 1)
		px(g, cx - roofW / 2 + 3, y + 1, col, roofW - 6, 2)
		px(g, cx - bodyW / 2, y + 5, col, bodyW, 8)
		// Lit windows.
		px(g, cx - 1, y + 7, '#8a4a5a', 2, 2)
		y += 14
	}
	px(g, cx - 14, y, col, 28, h - y)
	return c
}

/** A torii gate, front view. */
export function paintTorii(w = 60, h = 64): HTMLCanvasElement {
	const { c, g } = canvas(w, h)
	const red = PALETTE.vermilion
	const dark = PALETTE.vermilionDark
	// Kasagi: the curved top beam.
	px(g, 0, 4, dark, w, 2)
	px(g, 2, 2, red, w - 4, 3)
	px(g, 0, 1, red, 4, 2)
	px(g, w - 4, 1, red, 4, 2)
	px(g, 4, 6, '#14101c', w - 8, 2)
	// Nuki: the lower tie beam.
	px(g, 5, 16, red, w - 10, 3)
	px(g, 5, 19, dark, w - 10, 1)
	// Gakuzuka: the plaque post.
	px(g, w / 2 - 2, 8, red, 4, 8)
	// Pillars.
	const pl = 11
	const pr = w - 11 - 5
	for (const x of [pl, pr]) {
		px(g, x, 8, red, 5, h - 12)
		px(g, x + 4, 8, dark, 1, h - 12)
		px(g, x - 1, h - 6, '#1a1422', 7, 6)
	}
	return c
}

/** A stone lantern (tōrō) with a lit fire box. */
export function paintLantern(): HTMLCanvasElement {
	const w = 16
	const h = 32
	const { c, g } = canvas(w, h)
	const s = PALETTE.stone
	const d = PALETTE.stoneDark
	const l = PALETTE.stoneLit
	// Hōju: the finial.
	px(g, 7, 0, l, 2, 2)
	// Kasa: the roof.
	px(g, 4, 2, s, 8, 2)
	px(g, 1, 4, s, 14, 2)
	px(g, 0, 6, d, 16, 1)
	px(g, 1, 4, l, 6, 1)
	// Hibukuro: the fire box.
	px(g, 3, 7, d, 10, 7)
	px(g, 5, 8, PALETTE.lanternLight, 6, 5)
	px(g, 7, 9, PALETTE.lanternCore, 2, 3)
	px(g, 2, 14, s, 12, 2)
	// Sao: the post, and the base.
	px(g, 6, 16, s, 4, 10)
	px(g, 9, 16, d, 1, 10)
	px(g, 6, 16, l, 1, 10)
	px(g, 3, 26, s, 10, 2)
	px(g, 2, 28, d, 12, 4)
	px(g, 2, 28, s, 6, 1)
	return c
}

/** The battlefield floor, 640x235 (250..720 on screen), tileable. */
export function paintGround(seed = 11): HTMLCanvasElement {
	const w = HALF.w
	const top = FIELD.horizon
	const h = (FIELD.height - top) / 2
	const { c, g } = canvas(w, h)
	ditherBands(g, w, h, [PALETTE.groundFar, PALETTE.grass, PALETTE.groundNear])
	const rng = mulberry32(seed)

	// Grass speckle, denser near the viewer.
	for (let i = 0; i < 2600; i++) {
		const y = Math.floor(Math.pow(rng(), 0.7) * h)
		const x = Math.floor(rng() * w)
		px(g, x, y, rng() < 0.7 ? PALETTE.grassLit : PALETTE.grassTip)
	}

	// The four lanes: stone-flagged paths, thicker as they come closer.
	FIELD.laneFeet.forEach((feet, lane) => {
		const scale = FIELD.laneScale[lane]
		const cy = (feet - top) / 2 - 2
		const half = Math.round(5 * scale + 2)
		for (let x = 0; x < w; x++) {
			const wobble = Math.round(
				Math.sin((x / w) * Math.PI * 6 + lane) * 0.8,
			)
			const y0 = cy - half + wobble
			const y1 = cy + half + wobble
			for (let y = y0; y <= y1; y++) {
				const edge = y === y0 || y === y1
				const threshold = BAYER4[y & 3][x & 3]
				let col: string = PALETTE.path
				if (edge)
					col = threshold > 7 ? PALETTE.pathEdge : PALETTE.grassLit
				else if (y === y0 + 1) col = PALETTE.pathEdge
				else if (y === y1 - 1) col = PALETTE.pathDark
				px(g, x, y, col)
			}
		}
		// Flagstone seams and pebbles.
		const step = Math.round(14 * scale)
		for (
			let x = Math.floor(rng() * step);
			x < w;
			x += step + Math.floor(rng() * 4)
		) {
			for (let y = cy - half + 2; y <= cy + half - 2; y++)
				px(g, x, y, PALETTE.pathDark)
		}
		for (let i = 0; i < 40; i++) {
			px(
				g,
				Math.floor(rng() * w),
				cy - half + 2 + Math.floor(rng() * (half * 2 - 3)),
				PALETTE.pebble,
			)
		}
	})

	// Tufts that poke up between the lanes.
	for (let i = 0; i < 260; i++) {
		const x = Math.floor(rng() * w)
		const y = 6 + Math.floor(rng() * (h - 8))
		const tall = 1 + Math.floor(rng() * 3)
		for (let k = 0; k < tall; k++) px(g, x, y - k, PALETTE.grassTip)
		px(g, (x + 1) % w, y, PALETTE.grassLit)
	}
	return c
}

/** A soft radial light, for glows drawn with additive blending. */
export function paintGlow(size = 64): HTMLCanvasElement {
	const c = document.createElement('canvas')
	c.width = size
	c.height = size
	const g = c.getContext('2d') as CanvasRenderingContext2D
	const grad = g.createRadialGradient(
		size / 2,
		size / 2,
		0,
		size / 2,
		size / 2,
		size / 2,
	)
	grad.addColorStop(0, 'rgba(255,255,255,1)')
	grad.addColorStop(0.35, 'rgba(255,255,255,0.45)')
	grad.addColorStop(1, 'rgba(255,255,255,0)')
	g.fillStyle = grad
	g.fillRect(0, 0, size, size)
	return c
}

/** A horizontal haze band, tileable, opaque in the middle row. */
export function paintFog(seed = 3): HTMLCanvasElement {
	const w = HALF.w
	const h = 24
	const { c, g } = canvas(w, h)
	const rng = mulberry32(seed)
	const line = ridge(rng, w, 0, [2, 1.5, 1])
	for (let x = 0; x < w; x++) {
		for (let y = 0; y < h; y++) {
			const d = Math.abs(y - h / 2 - line[x] * 0.6) / (h / 2)
			const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16
			if (1 - d > threshold + 0.25) px(g, x, y, '#5b3f7a')
		}
	}
	return c
}

/**
 * The whole backdrop flattened onto one half-res canvas, for the menu.
 * The arena composes the layers itself so it can scroll them.
 */
export function paintPanorama(): HTMLCanvasElement {
	const { c, g } = canvas(HALF.w, HALF.h)
	const horizon = FIELD.horizon / 2
	g.drawImage(paintSky(), 0, 0)
	const moon = paintMoon()
	g.drawImage(moon, 540, 34)
	const far = paintMountains(
		21,
		70,
		40,
		[10, 6, 3],
		PALETTE.mtnFar,
		PALETTE.mtnFarRim,
	)
	g.drawImage(far, 0, horizon - 70)
	const mid = paintMountains(
		34,
		80,
		60,
		[7, 4, 2],
		PALETTE.mtnMid,
		PALETTE.mtnMidRim,
	)
	const pagoda = paintPagoda()
	g.drawImage(pagoda, 120, horizon - pagoda.height)
	g.drawImage(mid, 0, horizon - 80)
	g.drawImage(paintTrees(5), 0, horizon - 44)
	g.drawImage(paintGround(), 0, horizon)
	return c
}

/** A 9x8 pixel heart; `empty` draws just the outline. */
export function paintHeart(empty = false): HTMLCanvasElement {
	const rows = [
		'.##...##.',
		'#oo#.#oo#',
		'#ooo#ooo#',
		'#ooooooo#',
		'.#ooooo#.',
		'..#ooo#..',
		'...#o#...',
		'....#....',
	]
	const { c, g } = canvas(9, 8)
	rows.forEach((row, y) => {
		for (let x = 0; x < row.length; x++) {
			const ch = row[x]
			if (ch === '#') px(g, x, y, empty ? '#4a4566' : '#2a0b16')
			else if (ch === 'o') {
				if (empty) px(g, x, y, '#1a1630')
				else
					px(
						g,
						x,
						y,
						(x === 2 || x === 1) && y <= 2 ? '#ffb3c1' : '#ff4d6d',
					)
			}
		}
	})
	return c
}
