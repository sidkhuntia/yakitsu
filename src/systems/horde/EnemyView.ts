import Phaser from 'phaser'
import type { CharState } from '../typingEngine'
import type { Enemy, EnemyKind } from '../versus/arena'
import { bodyFont } from '../font'

import { CAST, footOrigin, type CastKey } from '../sprites'

/** The yokai that walk a normal wave, in rotation. */
const WAVE_CAST: CastKey[] = ['oni', 'kappa', 'kasa', 'bakeneko']

/** Which yokai a monster is. Sent monsters read as distinct kinds. */
export function castFor(kind: EnemyKind, id: number): CastKey {
	switch (kind) {
		case 'swarm':
			return 'hitodama'
		case 'shield':
			return 'samurai'
		case 'scramble':
			return 'tanuki'
		default:
			return WAVE_CAST[id % WAVE_CAST.length]
	}
}

/** Screen pixels per art pixel at lane scale 1; swarm wisps are smaller. */
const ART_SCALE = 2.5
const SWARM_SCALE = 2

/** Theme colours, shared with the HUD so a kind is the same colour everywhere. */
export const COLORS = {
	wave: 0x64ffda,
	sent: 0xff7ad9,
	good: 0x00e676,
	bad: 0xff5252,
	shield: 0x7fdcff,
	gold: 0xffb300,
	ink: 0x0b1020,
} as const

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

/**
 * The word floating over a monster: one text object per letter so each can
 * take its own colour as the player types.
 */
class WordTag extends Phaser.GameObjects.Container {
	private bg: Phaser.GameObjects.Rectangle
	private chars: Phaser.GameObjects.Text[] = []
	private caretBar: Phaser.GameObjects.Rectangle
	private word = ''
	private charW: number[] = []

	constructor(
		scene: Phaser.Scene,
		word: string,
		private readonly accent: number,
	) {
		super(scene, 0, 0)
		this.bg = scene.add
			.rectangle(0, 0, 10, 28, COLORS.ink, 0.92)
			.setStrokeStyle(2, accent, 0.7)
		this.caretBar = scene.add
			.rectangle(0, 0, 10, 3, COLORS.wave)
			.setVisible(false)
		this.add([this.bg, this.caretBar])
		this.setWord(word)
	}

	setWord(word: string): void {
		this.word = word
		for (const c of this.chars) c.destroy()
		this.chars = []
		this.charW = []

		const style = {
			fontFamily: bodyFont(),
			fontSize: '20px',
			color: '#ffffff',
		}
		let total = 0
		for (const ch of word) {
			const t = this.scene.add.text(0, 0, ch, style).setOrigin(0, 0.5)
			this.chars.push(t)
			this.charW.push(t.width + 1)
			total += t.width + 1
		}
		const padX = 8
		this.bg.setSize(total + padX * 2, 28)
		let x = -total / 2
		this.chars.forEach((t, i) => {
			t.setPosition(x, 0)
			x += this.charW[i]
		})
		this.add(this.chars)
		this.paint(0, null, false)
	}

	paint(
		caret: number,
		states: readonly CharState[] | null,
		locked: boolean,
	): void {
		this.chars.forEach((t, i) => {
			const s = states?.[i] ?? 'pending'
			t.setColor(
				s === 'correct'
					? '#00e676'
					: s === 'wrong'
						? '#ff5252'
						: '#ffffff',
			)
		})
		this.bg.setStrokeStyle(2, this.accent, locked ? 1 : 0.7)
		this.bg.setFillStyle(COLORS.ink, locked ? 1 : 0.92)

		const show = locked && caret < this.word.length
		this.caretBar.setVisible(show)
		if (show) {
			const total = this.charW.reduce((a, b) => a + b, 0)
			const before = this.charW.slice(0, caret).reduce((a, b) => a + b, 0)
			this.caretBar.setSize(this.charW[caret] - 1, 3)
			this.caretBar.setPosition(
				-total / 2 + before + (this.charW[caret] - 1) / 2,
				13,
			)
		}
	}

	get tagWidth(): number {
		return this.bg.width
	}
}

/**
 * One monster on a lane: sprite, word tag, shield ring and lock reticle.
 *
 * Positions are driven from the arena each frame via `place`; this class owns
 * only presentation and one-shot effects.
 */
export class EnemyView extends Phaser.GameObjects.Container {
	readonly enemyId: number
	readonly lane: number
	readonly cast: CastKey
	private readonly sprite: Phaser.GameObjects.Sprite
	private readonly tag: WordTag
	private readonly ring: Phaser.GameObjects.Graphics
	private readonly reticle: Phaser.GameObjects.Graphics
	private readonly flag?: Phaser.GameObjects.Text
	private readonly spriteScale: number
	private locked = false
	private dying = false
	private hitTimer?: Phaser.Time.TimerEvent
	private shielded: boolean
	private readonly kind: EnemyKind

	private readonly sent: boolean
	private tagBaseY = 0
	private tagLift = 0

	constructor(
		scene: Phaser.Scene,
		enemy: Enemy,
		laneScale: number,
		flagText?: string,
	) {
		super(scene, 0, 0)
		this.enemyId = enemy.id
		this.lane = enemy.lane
		this.kind = enemy.kind
		this.cast = enemy.personality ?? castFor(enemy.kind, enemy.id)
		const sent = enemy.origin === 'sent'
		const accent = sent ? COLORS.sent : COLORS.wave

		this.spriteScale =
			(enemy.kind === 'swarm' ? SWARM_SCALE : ART_SCALE) * laneScale
		this.shielded = enemy.shield > 0

		this.sprite = scene.add
			.sprite(0, 0, `${this.cast}_run`, 0)
			// Origin on the feet, so (0,0) is where the monster stands.
			.setOrigin(...footOrigin(this.cast))
			.setScale(this.spriteScale)
		this.sent = sent
		this.restoreTint()
		this.playLoop()

		// The tag floats just above the head.
		const top = CAST[this.cast].bodyH * this.spriteScale
		this.tag = new WordTag(scene, enemy.word, accent)
		this.tagBaseY = -top - 14
		this.tag.setPosition(0, this.tagBaseY)

		this.ring = scene.add.graphics()
		this.reticle = scene.add.graphics()
		this.reticle.setVisible(false)

		this.add([this.ring, this.sprite, this.tag, this.reticle])

		if (flagText) {
			this.flag = scene.add
				.text(0, -2, flagText, {
					fontFamily: 'Silkscreen',
					fontSize: '11px',
					color: hex(COLORS.sent),
					stroke: '#0b1020',
					strokeThickness: 3,
				})
				.setOrigin(0.5, 0)
			this.add(this.flag)
		}

		this.drawRing()
		this.drawReticle()
		scene.add.existing(this)
	}

	/** The looping animation: the samurai holds up its shield while it lasts. */
	private playLoop(): void {
		this.sprite.play(
			this.shielded && this.cast === 'samurai'
				? 'samurai_guard'
				: `${this.cast}_run`,
		)
	}

	private drawRing(): void {
		this.ring.clear()
		if (!this.shielded) return
		const body = CAST[this.cast].bodyH
		const r = body * 0.62 * this.spriteScale
		const cy = -body * 0.5 * this.spriteScale
		this.ring
			.lineStyle(3, COLORS.shield, 0.9)
			.strokeCircle(0, cy, r)
			.lineStyle(1, COLORS.shield, 0.35)
			.strokeCircle(0, cy, r + 5)
		this.scene.tweens.add({
			targets: this.ring,
			alpha: { from: 1, to: 0.55 },
			duration: 520,
			yoyo: true,
			repeat: -1,
		})
	}

	private drawReticle(): void {
		const w = (this.tag.tagWidth * this.tag.scaleX) / 2 + 10
		const top = this.tagBaseY - this.tagLift - 18
		const bottom = 14
		const c = 9
		this.reticle.clear().lineStyle(2, COLORS.wave, 1)
		for (const [sx, sy] of [
			[-1, -1],
			[1, -1],
			[-1, 1],
			[1, 1],
		] as const) {
			const x = sx * w
			const y = sy < 0 ? top : bottom
			this.reticle
				.beginPath()
				.moveTo(x - sx * c, y)
				.lineTo(x, y)
				.lineTo(x, y - sy * c)
				.strokePath()
		}
	}

	/** Raise the word tag, so it clears a neighbour's tag in the same lane. */
	setTagLift(px: number): void {
		if (px === this.tagLift) return
		this.tagLift = px
		this.tag.setY(this.tagBaseY - px)
		if (this.locked) this.drawReticle()
	}

	get tagLiftPx(): number {
		return this.tagLift
	}

	get tagSpan(): number {
		return this.tag.tagWidth
	}

	/** World position of the monster's feet. */
	place(x: number, y: number): void {
		this.setPosition(x, y)
	}

	setLocked(locked: boolean): void {
		this.locked = locked
		this.reticle.setVisible(locked)
		this.setDepth(locked ? 12 : 10)
		this.tag.setScale(locked ? 1.2 : 1)
		if (locked) {
			this.drawReticle()
			this.scene.tweens.add({
				targets: this.reticle,
				alpha: { from: 0.4, to: 1 },
				duration: 180,
			})
		}
		if (!locked) this.tag.paint(0, null, false)
	}

	setProgress(caret: number, states: readonly CharState[]): void {
		this.tag.paint(caret, states, this.locked)
	}

	setWord(word: string): void {
		this.tag.setWord(word)
		this.tag.paint(0, null, this.locked)
		this.drawReticle()
	}

	/** Brief recoil on a correct key. */
	private restoreTint(): void {
		if (this.sent) this.sprite.setTint(COLORS.sent)
		else this.sprite.clearTint()
	}

	/** A one-frame white flash: the impact of a keystroke. */
	private flash(): void {
		this.sprite.setTintFill(0xffffff)
		this.scene.time.delayedCall(50, () => {
			if (this.active) this.restoreTint()
		})
	}

	hit(): void {
		if (this.dying) return
		this.flash()
		this.sprite.play(`${this.cast}_hit`)
		this.hitTimer?.remove(false)
		this.hitTimer = this.scene.time.delayedCall(220, () => {
			if (this.dying || !this.active) return
			this.playLoop()
		})
	}

	/** Pop the shield: ring bursts, skeleton lowers its guard. */
	breakShield(): void {
		this.shielded = false
		this.scene.tweens.killTweensOf(this.ring)
		this.scene.tweens.add({
			targets: this.ring,
			scale: 1.6,
			alpha: 0,
			duration: 260,
			ease: 'Quad.easeOut',
			onComplete: () => {
				this.ring.clear()
				this.ring.setScale(1).setAlpha(1)
			},
		})
		this.playLoop()
	}

	get feet(): { x: number; y: number } {
		return { x: this.x, y: this.y }
	}

	get isShielded(): boolean {
		return this.shielded
	}

	/** Death animation, then removal. Detached from the simulation already. */
	die(): void {
		if (this.dying) return
		this.dying = true
		this.reticle.setVisible(false)
		this.ring.clear()
		this.tag.setVisible(false)
		this.flag?.setVisible(false)
		this.hitTimer?.remove(false)
		this.sprite.play(`${this.cast}_death`)
		this.scene.tweens.add({
			targets: this,
			alpha: 0,
			delay: 380,
			duration: 220,
			onComplete: () => this.destroy(),
		})
	}

	/** Vanish when it reaches the player: no death animation, just gone. */
	vanish(): void {
		if (this.dying) return
		this.dying = true
		this.scene.tweens.add({
			targets: this,
			alpha: 0,
			scale: 1.25,
			duration: 160,
			onComplete: () => this.destroy(),
		})
	}

	get isDying(): boolean {
		return this.dying
	}

	/** True for kinds that deserve a heavier kill effect. */
	get isHeavy(): boolean {
		return this.kind === 'shield' || this.kind === 'scramble'
	}

	override destroy(fromScene?: boolean): void {
		this.hitTimer?.remove(false)
		this.scene?.tweens.killTweensOf(this.ring)
		super.destroy(fromScene)
	}
}
