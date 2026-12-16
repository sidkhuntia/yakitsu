import { describe, expect, it } from 'vitest'
import { bakeAll } from '../bake'
import { CAST, type CastKey } from '../cast'
import type { Pix } from '../pixel'

const sheets = bakeAll()
const keys = Object.keys(CAST) as CastKey[]

/** Lowest painted row, or -1 for an empty frame. */
const lowestRow = (p: Pix): number => {
	for (let y = p.h - 1; y >= 0; y--)
		for (let x = 0; x < p.w; x++) if (p.isSet(x, y)) return y
	return -1
}

/** True if any painted pixel touches the frame's edge: the art was clipped. */
const touchesEdge = (p: Pix): boolean => {
	for (let x = 0; x < p.w; x++)
		if (p.isSet(x, 0) || p.isSet(x, p.h - 1)) return true
	for (let y = 0; y < p.h; y++)
		if (p.isSet(0, y) || p.isSet(p.w - 1, y)) return true
	return false
}

describe('baked sprites', () => {
	it.each(keys)('%s has run, hit and death strips', (key) => {
		expect(sheets.get(`${key}_run`)?.frames).toHaveLength(
			CAST[key].runFrames,
		)
		expect(sheets.get(`${key}_hit`)?.frames.length).toBeGreaterThan(0)
		expect(sheets.get(`${key}_death`)?.frames.length).toBeGreaterThan(3)
	})

	it.each(keys)('%s stands on its foot row and fits its frame', (key) => {
		const m = CAST[key]
		const frames = sheets.get(`${key}_run`)!.frames
		for (const f of frames) {
			expect(f.coverage).toBeGreaterThan(150)
			expect(touchesEdge(f)).toBe(false)
			// Nothing sinks below the ground (the outline sits one under the feet).
			expect(lowestRow(f)).toBeLessThanOrEqual(m.footY + 1)
		}
		// Walkers and hoppers plant a foot on the foot row at some point; the
		// floating wisp never touches down.
		const planted = Math.max(...frames.map(lowestRow))
		if (key === 'hitodama') expect(planted).toBeLessThan(m.footY)
		else expect(planted).toBeGreaterThanOrEqual(m.footY)
	})

	it('the death fades out: the last frame keeps a fraction of the body', () => {
		for (const key of keys) {
			const death = sheets.get(`${key}_death`)!.frames
			const run0 = sheets.get(`${key}_run`)!.frames[0]
			expect(death[death.length - 1].coverage).toBeLessThan(
				run0.coverage * 0.25,
			)
		}
	})

	it('the samurai has a shield guard loop', () => {
		expect(sheets.get('samurai_guard')?.frames.length).toBeGreaterThan(1)
	})
})
