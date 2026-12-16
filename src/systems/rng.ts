/**
 * Seeded randomness.
 *
 * Versus needs both players to be dealt the same words in the same order, so
 * everything the match shares must come from a seeded stream rather than
 * `Math.random`. Phaser-free so it is testable in plain Node.
 */

export type Rng = () => number

/** mulberry32: tiny, fast, and good enough for word dealing. */
export function mulberry32(seed: number): Rng {
	let a = seed >>> 0
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/** Uniform integer in [0, n). */
export function randInt(rng: Rng, n: number): number {
	return Math.floor(rng() * n)
}

/** Fisher-Yates, returning a new array. */
export function shuffled<T>(rng: Rng, items: readonly T[]): T[] {
	const out = items.slice()
	for (let i = out.length - 1; i > 0; i--) {
		const j = randInt(rng, i + 1)
		;[out[i], out[j]] = [out[j], out[i]]
	}
	return out
}

/** Derive an independent stream from a base seed and a salt. */
export function deriveSeed(seed: number, salt: number): number {
	return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ salt) >>> 0
}
