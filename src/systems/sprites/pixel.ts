/**
 * A tiny pixel-art painter: an indexed bitmap plus the shading and outlining
 * passes that make flat shapes read as sprites.
 *
 * Phaser-free and DOM-free until `drawTo`, so sprites can be painted and
 * inspected in tests.
 */

/** A pixel predicate: is (x, y) inside the shape? */
export type Mask = (x: number, y: number) => boolean

/** Three tones of one material: shadow, base, lit edge. */
export type Ramp = readonly [dark: number, mid: number, light: number]

const EMPTY = -1

export const ellipse =
	(cx: number, cy: number, rx: number, ry: number): Mask =>
	(x, y) => {
		const dx = (x + 0.5 - cx) / rx
		const dy = (y + 0.5 - cy) / ry
		return dx * dx + dy * dy <= 1
	}

export const rect =
	(x0: number, y0: number, w: number, h: number): Mask =>
	(x, y) =>
		x >= x0 && x < x0 + w && y >= y0 && y < y0 + h

/** Convex quad from four corners, clockwise or not. */
export const quad = (pts: readonly (readonly [number, number])[]): Mask => {
	return (x, y) => {
		const px = x + 0.5
		const py = y + 0.5
		let sign = 0
		for (let i = 0; i < pts.length; i++) {
			const [ax, ay] = pts[i]
			const [bx, by] = pts[(i + 1) % pts.length]
			const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
			if (cross === 0) continue
			const s = Math.sign(cross)
			if (sign === 0) sign = s
			else if (s !== sign) return false
		}
		return true
	}
}

/** A thick segment: a capsule from (x0, y0) to (x1, y1). */
export const capsule = (
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	r: number,
): Mask => {
	const dx = x1 - x0
	const dy = y1 - y0
	const len2 = dx * dx + dy * dy || 1
	return (x, y) => {
		const px = x + 0.5 - x0
		const py = y + 0.5 - y0
		const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2))
		const ex = px - t * dx
		const ey = py - t * dy
		return ex * ex + ey * ey <= r * r
	}
}

export const union =
	(...ms: Mask[]): Mask =>
	(x, y) =>
		ms.some((m) => m(x, y))

export const minus =
	(a: Mask, b: Mask): Mask =>
	(x, y) =>
		a(x, y) && !b(x, y)

export const shift =
	(m: Mask, dx: number, dy: number): Mask =>
	(x, y) =>
		m(x - dx, y - dy)

export class Pix {
	private readonly px: Int32Array

	constructor(
		readonly w: number,
		readonly h: number,
	) {
		this.px = new Int32Array(w * h).fill(EMPTY)
	}

	get(x: number, y: number): number {
		if (x < 0 || y < 0 || x >= this.w || y >= this.h) return EMPTY
		return this.px[y * this.w + x]
	}

	isSet(x: number, y: number): boolean {
		return this.get(x, y) !== EMPTY
	}

	set(x: number, y: number, c: number): void {
		x = Math.round(x)
		y = Math.round(y)
		if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
		this.px[y * this.w + x] = c
	}

	clear(x: number, y: number): void {
		this.set(x, y, EMPTY)
	}

	fill(m: Mask, c: number): this {
		for (let y = 0; y < this.h; y++)
			for (let x = 0; x < this.w; x++)
				if (m(x, y)) this.px[y * this.w + x] = c
		return this
	}

	/**
	 * Fill with light from the upper right: a lit rim on the top and right
	 * edges, shadow along the bottom and left, the base tone between.
	 */
	blob(m: Mask, [dark, mid, light]: Ramp): this {
		for (let y = 0; y < this.h; y++)
			for (let x = 0; x < this.w; x++) {
				if (!m(x, y)) continue
				let c = mid
				if (!m(x, y + 2) || !m(x - 1, y + 1) || !m(x - 2, y)) c = dark
				else if (!m(x, y - 1) || (!m(x + 1, y) && !m(x + 1, y - 1)))
					c = light
				this.px[y * this.w + x] = c
			}
		return this
	}

	/** A one-pixel line, Bresenham. */
	line(x0: number, y0: number, x1: number, y1: number, c: number): this {
		x0 = Math.round(x0)
		y0 = Math.round(y0)
		x1 = Math.round(x1)
		y1 = Math.round(y1)
		const dx = Math.abs(x1 - x0)
		const dy = -Math.abs(y1 - y0)
		const sx = x0 < x1 ? 1 : -1
		const sy = y0 < y1 ? 1 : -1
		let err = dx + dy
		for (;;) {
			this.set(x0, y0, c)
			if (x0 === x1 && y0 === y1) break
			const e2 = 2 * err
			if (e2 >= dy) {
				err += dy
				x0 += sx
			}
			if (e2 <= dx) {
				err += dx
				y0 += sy
			}
		}
		return this
	}

	/**
	 * Paint a hand-drawn stamp. Each character of `rows` looks up a colour in
	 * `key`; characters not in the key (conventionally '.') are skipped.
	 */
	stamp(
		rows: readonly string[],
		x: number,
		y: number,
		key: Record<string, number>,
		flipX = false,
	): this {
		x = Math.round(x)
		y = Math.round(y)
		rows.forEach((row, j) => {
			for (let i = 0; i < row.length; i++) {
				const c = key[row[i]]
				if (c === undefined) continue
				this.set(flipX ? x + row.length - 1 - i : x + i, y + j, c)
			}
		})
		return this
	}

	/** Ring every painted shape with a one-pixel outline (4-neighbour). */
	outline(c: number): this {
		const add: number[] = []
		for (let y = 0; y < this.h; y++)
			for (let x = 0; x < this.w; x++) {
				if (this.isSet(x, y)) continue
				if (
					this.isSet(x - 1, y) ||
					this.isSet(x + 1, y) ||
					this.isSet(x, y - 1) ||
					this.isSet(x, y + 1)
				)
					add.push(y * this.w + x)
			}
		for (const i of add) this.px[i] = c
		return this
	}

	/** Copy another bitmap on top of this one; empty pixels stay see-through. */
	paste(src: Pix, ox = 0, oy = 0): this {
		for (let y = 0; y < src.h; y++)
			for (let x = 0; x < src.w; x++) {
				const c = src.get(x, y)
				if (c !== EMPTY) this.set(x + ox, y + oy, c)
			}
		return this
	}

	/** Recolour every painted pixel through `f`; return EMPTY to erase. */
	map(f: (c: number, x: number, y: number) => number): this {
		for (let y = 0; y < this.h; y++)
			for (let x = 0; x < this.w; x++) {
				const i = y * this.w + x
				if (this.px[i] !== EMPTY) this.px[i] = f(this.px[i], x, y)
			}
		return this
	}

	/** Count of painted pixels: a cheap fingerprint for tests. */
	get coverage(): number {
		let n = 0
		for (const c of this.px) if (c !== EMPTY) n++
		return n
	}

	/** Write into a 2D context at (ox, oy), one canvas pixel per art pixel. */
	drawTo(ctx: CanvasRenderingContext2D, ox: number, oy: number): void {
		const img = ctx.createImageData(this.w, this.h)
		for (let i = 0; i < this.px.length; i++) {
			const c = this.px[i]
			if (c === EMPTY) continue
			img.data[i * 4] = (c >> 16) & 255
			img.data[i * 4 + 1] = (c >> 8) & 255
			img.data[i * 4 + 2] = c & 255
			img.data[i * 4 + 3] = 255
		}
		ctx.putImageData(img, ox, oy)
	}
}

export { EMPTY }
