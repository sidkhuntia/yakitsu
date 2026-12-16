import Phaser from 'phaser'
import {
	FIELD,
	HALF,
	PALETTE,
	paintFog,
	paintGlow,
	paintGround,
	paintHeart,
	paintLantern,
	paintMoon,
	paintMountains,
	paintPagoda,
	paintSky,
	paintTorii,
	paintTrees,
} from './paint'

const S = 2

/** Paint every scenery texture once per game; later scenes reuse them. */
export function ensureTextures(scene: Phaser.Scene): void {
	const t = scene.textures
	if (t.exists('sc_sky')) return
	t.addCanvas('sc_sky', paintSky())
	t.addCanvas('sc_moon', paintMoon())
	t.addCanvas(
		'sc_far',
		paintMountains(
			21,
			70,
			40,
			[10, 6, 3],
			PALETTE.mtnFar,
			PALETTE.mtnFarRim,
		),
	)
	// The mid range carries a pagoda, so its canvas is tall enough for the spire.
	const mid = paintMountains(
		34,
		80,
		60,
		[7, 4, 2],
		PALETTE.mtnMid,
		PALETTE.mtnMidRim,
	)
	const pagoda = paintPagoda()
	const g = mid.getContext('2d') as CanvasRenderingContext2D
	g.drawImage(pagoda, 120, 80 - pagoda.height)
	t.addCanvas('sc_mid', mid)
	t.addCanvas('sc_trees', paintTrees(5))
	t.addCanvas('sc_ground', paintGround())
	t.addCanvas('sc_lantern', paintLantern())
	t.addCanvas('sc_torii', paintTorii())
	t.addCanvas('sc_glow', paintGlow())
	t.addCanvas('sc_fog', paintFog())
	const dot = document.createElement('canvas')
	dot.width = 2
	dot.height = 2
	const dg = dot.getContext('2d') as CanvasRenderingContext2D
	dg.fillStyle = '#ffffff'
	dg.fillRect(0, 0, 2, 2)
	t.addCanvas('sc_px', dot)
	t.addCanvas('sc_heart', paintHeart())
	t.addCanvas('sc_heart_empty', paintHeart(true))
}

/**
 * The arena's world: sky, parallax ranges, the shrine floor with its four
 * lanes, a lantern guarding the end of each lane, and ambient life.
 *
 * Owns no game state. The scene calls `update` with how fast the world should
 * appear to move, and the effect hooks when something happens.
 */
export class Scenery {
	private readonly scrolling: {
		sprite: Phaser.GameObjects.TileSprite
		rate: number
	}[] = []
	private readonly lanternGlows: Phaser.GameObjects.Image[] = []
	private readonly lanterns: Phaser.GameObjects.Image[] = []
	private readonly ward: Phaser.GameObjects.Graphics
	private readonly wardGlow: Phaser.GameObjects.Image
	private wardPhase = 0
	private readonly stars: Phaser.GameObjects.Image[] = []
	private readonly embers: Phaser.GameObjects.Particles.ParticleEmitter
	private fever = false

	constructor(private readonly scene: Phaser.Scene) {
		ensureTextures(scene)
		const add = scene.add
		const horizon = FIELD.horizon

		add.image(0, 0, 'sc_sky').setOrigin(0).setScale(S).setDepth(-30)

		// Twinkling foreground stars, on top of the painted ones.
		const rng = new Phaser.Math.RandomDataGenerator(['yakitsu-stars'])
		for (let i = 0; i < 26; i++) {
			const star = add
				.image(
					rng.between(0, 1280),
					rng.between(8, horizon - 90),
					'sc_px',
				)
				.setDepth(-29)
				.setAlpha(rng.realInRange(0.3, 1))
				.setTint(rng.pick([0xffffff, 0xc9c3ff, 0xffe9b0]))
			this.stars.push(star)
			scene.tweens.add({
				targets: star,
				alpha: 0.1,
				duration: rng.between(900, 2600),
				yoyo: true,
				repeat: -1,
				delay: rng.between(0, 2000),
			})
		}

		const moonX = 900
		const moonY = 118
		add.image(moonX, moonY, 'sc_glow')
			.setScale(7)
			.setTint(0xb07ad0)
			.setAlpha(0.35)
			.setBlendMode(Phaser.BlendModes.ADD)
			.setDepth(-28)
		add.image(moonX, moonY, 'sc_moon').setScale(S).setDepth(-27)

		this.layer('sc_far', horizon - 140, 0.05, -26)
		this.layer('sc_mid', horizon - 160, 0.12, -25)
		this.layer('sc_fog', horizon - 46, 0.2, -24).setAlpha(0.35)
		this.layer('sc_trees', horizon - 88, 0.3, -23)
		this.layer('sc_ground', horizon, 1, -22)

		// A torii framing the hero's end of the field.
		add.image(FIELD.heroX - 4, horizon + 12, 'sc_torii')
			.setOrigin(0.5, 1)
			.setScale(S)
			.setDepth(-21)

		// Moonlight haze over the far lanes, darkness pooling at the bottom.
		const shade = add.graphics().setDepth(-20)
		shade.fillGradientStyle(
			0x2a1a4a,
			0x2a1a4a,
			0x2a1a4a,
			0x2a1a4a,
			0.35,
			0.35,
			0,
			0,
		)
		shade.fillRect(0, horizon, 1280, 90)
		shade.fillGradientStyle(
			0x05040c,
			0x05040c,
			0x05040c,
			0x05040c,
			0,
			0,
			0.55,
			0.55,
		)
		shade.fillRect(0, 620, 1280, 100)

		// The ward: a shimmering line the monsters must not cross.
		const top = FIELD.laneFeet[0] - 70
		const bottom = FIELD.laneFeet[3] + 16
		this.wardGlow = add
			.image(FIELD.barrierX, (top + bottom) / 2, 'sc_glow')
			.setDisplaySize(70, bottom - top + 80)
			.setTint(0x64ffda)
			.setAlpha(0.18)
			.setBlendMode(Phaser.BlendModes.ADD)
			.setDepth(-19)
		this.ward = add.graphics().setDepth(-18)

		FIELD.laneFeet.forEach((feet, lane) => {
			const scale = FIELD.laneScale[lane] * S
			const glow = add
				.image(FIELD.barrierX, feet - 34 * scale * 0.5, 'sc_glow')
				.setScale(1.3 * scale)
				.setTint(0xffb347)
				.setAlpha(0.42)
				.setBlendMode(Phaser.BlendModes.ADD)
				.setDepth(5)
			this.lanternGlows.push(glow)
			scene.tweens.add({
				targets: glow,
				alpha: 0.28,
				duration: 420 + lane * 90,
				yoyo: true,
				repeat: -1,
				ease: 'Sine.easeInOut',
			})
			this.lanterns.push(
				add
					.image(FIELD.barrierX, feet + 2, 'sc_lantern')
					.setOrigin(0.5, 1)
					.setScale(scale)
					.setDepth(4 + lane * 0.01),
			)
		})

		this.ambient()
		this.embers = add
			.particles(0, 0, 'sc_px', {
				x: { min: FIELD.barrierX - 30, max: 1280 },
				y: { min: FIELD.laneFeet[0], max: FIELD.laneFeet[3] },
				lifespan: 1400,
				speedY: { min: -90, max: -40 },
				speedX: { min: -20, max: 20 },
				scale: { start: 2, end: 0 },
				tint: [0xffc14d, 0xff8a3d, 0xfff0b0],
				blendMode: Phaser.BlendModes.ADD,
				frequency: 40,
				emitting: false,
			})
			.setDepth(7)
	}

	private layer(
		key: string,
		y: number,
		rate: number,
		depth: number,
	): Phaser.GameObjects.TileSprite {
		const tex = this.scene.textures
			.get(key)
			.getSourceImage() as HTMLCanvasElement
		const sprite = this.scene.add
			.tileSprite(0, y, HALF.w, tex.height, key)
			.setOrigin(0)
			.setScale(S)
			.setDepth(depth)
		this.scrolling.push({ sprite, rate })
		return sprite
	}

	/** Fireflies over the field and petals drifting across it. */
	private ambient(): void {
		const add = this.scene.add
		add.particles(0, 0, 'sc_px', {
			x: { min: 0, max: 1280 },
			y: { min: FIELD.horizon - 20, max: 700 },
			lifespan: { min: 2600, max: 5200 },
			speedX: { min: -14, max: 14 },
			speedY: { min: -18, max: 6 },
			scale: { min: 1, max: 2 },
			// Fade in and out over each firefly's life.
			alpha: {
				onEmit: () => 0,
				onUpdate: (_p: unknown, _k: string, t: number) =>
					Math.sin(t * Math.PI) * 0.9,
			},
			tint: [0xd8ff7a, 0xfff2a8, 0x9dffd8],
			blendMode: Phaser.BlendModes.ADD,
			frequency: 160,
			quantity: 1,
		}).setDepth(6)
		add.particles(0, 0, 'sc_px', {
			x: { min: 200, max: 1500 },
			y: -10,
			lifespan: 9000,
			speedX: { min: -70, max: -30 },
			speedY: { min: 30, max: 60 },
			scaleX: { min: 1.5, max: 2.5 },
			scaleY: 1,
			rotate: { min: 0, max: 360 },
			tint: [0xffb7d5, 0xff8fbf, 0xffd6e8],
			alpha: 0.8,
			frequency: 520,
		}).setDepth(33)
	}

	/** Advance parallax. `speed` is the ground's apparent speed in px/s. */
	update(deltaMs: number, speed: number): void {
		const dx = (speed * deltaMs) / 1000 / S
		for (const l of this.scrolling) l.sprite.tilePositionX += dx * l.rate
		this.wardPhase += deltaMs / 1000
		this.drawWard()
	}

	private drawWard(): void {
		const g = this.ward.clear()
		const x = FIELD.barrierX
		const top = FIELD.laneFeet[0] - 70
		const bottom = FIELD.laneFeet[3] + 12
		const seg = 14
		const off = (this.wardPhase * 24) % seg
		for (let y = top - seg + off; y < bottom; y += seg) {
			const a = 0.35 + 0.35 * Math.sin(y * 0.05 + this.wardPhase * 3)
			g.fillStyle(0x64ffda, a)
			g.fillRect(x - 1, Math.max(top, y), 2, 6)
		}
	}

	/** A monster reached this lane's lantern. */
	breach(lane: number): void {
		const glow = this.lanternGlows[lane]
		const lantern = this.lanterns[lane]
		if (!glow || !lantern) return
		glow.setTint(0xff5252)
		this.wardGlow.setTint(0xff5252).setAlpha(0.6)
		this.scene.tweens.add({
			targets: lantern,
			x: { from: FIELD.barrierX - 4, to: FIELD.barrierX },
			duration: 260,
			ease: 'Bounce.easeOut',
		})
		this.scene.time.delayedCall(380, () => {
			glow.setTint(0xffb347)
			this.wardGlow
				.setTint(this.fever ? 0xffc14d : 0x64ffda)
				.setAlpha(this.fever ? 0.42 : 0.18)
		})
	}

	/** Brighten one lane's lantern while the player is targeting it. */
	focus(lane: number | null): void {
		this.lanternGlows.forEach((g, i) =>
			g.setScale((i === lane ? 1.9 : 1.3) * FIELD.laneScale[i] * S),
		)
	}

	/** A long flawless combo: the ward burns gold and embers rise off the field. */
	setFever(on: boolean): void {
		if (on === this.fever) return
		this.fever = on
		this.wardGlow.setTint(on ? 0xffc14d : 0x64ffda)
		this.scene.tweens.add({
			targets: this.wardGlow,
			alpha: on ? 0.42 : 0.18,
			duration: 300,
		})
		this.embers.emitting = on
	}

	/** On defeat, every lantern goes dark. */
	extinguish(): void {
		for (const g of this.lanternGlows) {
			this.scene.tweens.killTweensOf(g)
			this.scene.tweens.add({ targets: g, alpha: 0, duration: 600 })
		}
		this.scene.tweens.add({
			targets: this.wardGlow,
			alpha: 0,
			duration: 600,
		})
		this.ward.setVisible(false)
	}
}
