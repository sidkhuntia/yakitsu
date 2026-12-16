import Phaser from 'phaser'

/**
 * Pixel-square particle bursts, tinted per call.
 *
 * One emitter is reused for every burst. The shared `Particles` helper in
 * `Hud.ts` is not used here: it calls `setConfig` per burst, which resets the
 * emitter to defaults, so its tint, scale and lifespan never apply.
 */
export class Fx {
	private static readonly KEY = '__pixel4'
	private readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter
	private color = 0xffffff
	private lo = 40
	private hi = 240

	constructor(scene: Phaser.Scene) {
		if (!scene.textures.exists(Fx.KEY)) {
			const tex = scene.textures.createCanvas(Fx.KEY, 4, 4)
			if (tex) {
				const ctx = tex.getContext()
				ctx.fillStyle = '#ffffff'
				ctx.fillRect(0, 0, 4, 4)
				tex.refresh()
			}
		}
		this.emitter = scene.add
			.particles(0, 0, Fx.KEY, {
				lifespan: { min: 280, max: 640 },
				angle: { min: 0, max: 360 },
				speed: {
					onEmit: () => Phaser.Math.FloatBetween(this.lo, this.hi),
				},
				scale: { start: 1.5, end: 0 },
				alpha: { start: 1, end: 0 },
				gravityY: 320,
				emitting: false,
				tint: { onEmit: () => this.color },
			})
			.setDepth(30)
	}

	burst(x: number, y: number, color: number, count = 14, speed = 240): void {
		this.color = color
		// `setConfig` would replace the whole emitter config (tint, lifespan,
		// scale), so the per-burst values are read through onEmit instead.
		this.lo = speed * 0.3
		this.hi = speed
		this.emitter.emitParticleAt(x, y, count)
	}
}
