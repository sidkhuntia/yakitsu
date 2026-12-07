import type Phaser from 'phaser'
import { bakeAll, stripCanvas } from './bake'
import { CAST, type CastKey } from './cast'

export { CAST, type CastKey } from './cast'

/**
 * Register every baked strip as a spritesheet texture with a matching
 * animation, both keyed `<member>_<strip>` (e.g. `oni_run`). Idempotent.
 */
export function ensureSprites(scene: Phaser.Scene): void {
	for (const [key, sheet] of bakeAll()) {
		if (!scene.textures.exists(key)) {
			const [f0] = sheet.frames
			const tex = scene.textures.addCanvas(key, stripCanvas(sheet))
			if (!tex) continue
			sheet.frames.forEach((_, i) =>
				tex.add(i, 0, i * f0.w, 0, f0.w, f0.h),
			)
		}
		if (!scene.anims.exists(key))
			scene.anims.create({
				key,
				frames: scene.anims.generateFrameNumbers(key, {
					start: 0,
					end: sheet.frames.length - 1,
				}),
				frameRate: sheet.fps,
				repeat: sheet.repeat,
			})
	}
}

/** Origin that puts a member's feet at the sprite's position. */
export function footOrigin(key: CastKey): [number, number] {
	const m = CAST[key]
	return [0.5, (m.footY + 0.5) / m.h]
}
