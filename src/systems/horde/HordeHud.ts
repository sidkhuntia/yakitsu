import Phaser from 'phaser'
import type { SendKind } from '../versus/sendRules'
import { VERSUS } from '../tuning'
import { COLORS } from './EnemyView'
import { ensureTextures } from '../scenery/Scenery'

const MUTED = '#a59bd0'
const DEPTH = 40
const BAND_H = 70

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

const SEND_GLYPH: Record<SendKind, string> = {
	swarm: 'S',
	shield: 'H',
	scramble: 'X',
}

export interface InboundChip {
	kind: SendKind
	msLeft: number
}

export interface HudOptions {
	versus: boolean
	maxLives: number
	opponentName: string
	/** Solo: the best score to beat, shown dino-style as HI. */
	best: number
}

const pad = (n: number): string =>
	String(Math.max(0, Math.floor(n))).padStart(6, '0')

/**
 * The thin band of chrome over the arena.
 *
 * Solo reads like an arcade cabinet: hearts on the left, HI and score on the
 * right. Versus mirrors the two players across the band, with the send charge
 * between them and the rival's incoming attacks queued under their name.
 */
export class HordeHud {
	private readonly objs: Phaser.GameObjects.GameObject[] = []
	private readonly hearts: Phaser.GameObjects.Image[] = []
	private readonly rivalHearts: Phaser.GameObjects.Image[] = []
	private readonly pips: Phaser.GameObjects.Graphics
	private readonly score: Phaser.GameObjects.Text
	private readonly hi?: Phaser.GameObjects.Text
	private readonly clock: Phaser.GameObjects.Text
	private readonly comboT: Phaser.GameObjects.Text
	private readonly wpmT: Phaser.GameObjects.Text
	private readonly levelT?: Phaser.GameObjects.Text
	private readonly chargeT?: Phaser.GameObjects.Text
	private readonly rivalWpm?: Phaser.GameObjects.Text
	private readonly rivalWord?: Phaser.GameObjects.Text
	private readonly rivalWordDone?: Phaser.GameObjects.Text
	private readonly rivalBox?: Phaser.GameObjects.Rectangle
	private readonly inbound: Phaser.GameObjects.Graphics
	private readonly inboundGlyphs: Phaser.GameObjects.Text[] = []
	private readonly hintT: Phaser.GameObjects.Text
	private readonly toasts: Phaser.GameObjects.Text[] = []

	private shownScore = 0
	private targetScore = 0
	private best: number
	private beatBest = false

	constructor(
		private readonly scene: Phaser.Scene,
		private readonly opts: HudOptions,
	) {
		ensureTextures(scene)
		this.best = opts.best
		const add = scene.add
		const text = (
			x: number,
			y: number,
			s: string,
			size: number,
			color = '#ffffff',
			ox = 0,
			oy = 0.5,
		): Phaser.GameObjects.Text =>
			this.track(
				add
					.text(x, y, s, {
						fontFamily: 'Silkscreen',
						fontSize: `${size}px`,
						color,
						stroke: '#0a0818',
						strokeThickness: Math.max(3, Math.round(size / 6)),
					})
					.setOrigin(ox, oy)
					.setDepth(DEPTH),
			)

		const band = this.track(add.graphics().setDepth(DEPTH - 1))
		band.fillGradientStyle(
			0x07060f,
			0x07060f,
			0x07060f,
			0x07060f,
			0.85,
			0.85,
			0,
			0,
		)
		band.fillRect(0, 0, 1280, BAND_H + 24)

		const v = opts.versus
		if (v) text(28, 20, 'YOU', 14, hex(COLORS.wave), 0)
		const heartsY = v ? 46 : 34
		for (let i = 0; i < opts.maxLives; i++) {
			this.hearts.push(
				this.track(
					add
						.image(36 + i * 24, heartsY, 'sc_heart')
						.setScale(2)
						.setDepth(DEPTH),
				),
			)
		}
		const afterHearts = 36 + opts.maxLives * 24 + 6

		if (v) {
			this.score = text(afterHearts, heartsY, '0', 18, '#ffffff', 0)
			this.clock = text(640, 20, '00:00', 14, MUTED, 0.5)
			this.chargeT = text(640, 66, '', 11, MUTED, 0.5)
			this.comboT = text(
				afterHearts + 120,
				heartsY,
				'',
				16,
				hex(COLORS.gold),
				0,
			)
			this.wpmT = text(28, 76, '', 11, MUTED, 0)
		} else {
			this.chargeT = text(640, 70, '', 12, MUTED, 0.5)
			this.hi = text(1252 - 150, 34, `HI ${pad(opts.best)}`, 22, MUTED, 1)
			this.score = text(1252, 34, pad(0), 22, '#ffffff', 1)
			this.clock = text(640, 22, '', 12, MUTED, 0.5)
			this.levelT = text(
				afterHearts + 8,
				heartsY,
				'PACE 22 WPM',
				14,
				MUTED,
				0,
			)
			this.comboT = text(640, 40, '', 22, hex(COLORS.gold), 0.5)
			this.wpmT = text(1252, 62, '', 12, MUTED, 1)
		}

		this.pips = this.track(add.graphics().setDepth(DEPTH))

		if (v) {
			const name = opts.opponentName.toUpperCase().slice(0, 12)
			text(1252, 20, name, 14, hex(COLORS.gold), 1)
			const n = opts.maxLives
			for (let i = 0; i < n; i++) {
				this.rivalHearts.push(
					this.track(
						add
							.image(1244 - (n - 1 - i) * 24, 46, 'sc_heart')
							.setScale(2)
							.setDepth(DEPTH),
					),
				)
			}
			this.rivalWpm = text(1244 - n * 24 - 6, 46, '', 12, MUTED, 1)

			this.rivalBox = this.track(
				add
					.rectangle(1252, 92, 10, 30, 0x0a0818, 0.7)
					.setOrigin(1, 0.5)
					.setStrokeStyle(2, COLORS.gold, 0.5)
					.setDepth(DEPTH - 1)
					.setVisible(false),
			)
			this.rivalWordDone = text(0, 92, '', 16, hex(COLORS.gold), 0)
			this.rivalWord = text(0, 92, '', 16, '#d8d2f0', 0)
		}

		this.inbound = this.track(add.graphics().setDepth(DEPTH))
		this.hintT = text(640, 700, '', 13, MUTED, 0.5)
		this.setLives(opts.maxLives)
	}

	private track<T extends Phaser.GameObjects.GameObject>(o: T): T {
		this.objs.push(o)
		return o
	}

	// --------------------------------------------------------------- player

	setLives(n: number): void {
		this.hearts.forEach((h, i) =>
			h.setTexture(i < n ? 'sc_heart' : 'sc_heart_empty'),
		)
	}

	punchLives(): void {
		this.scene.tweens.add({
			targets: this.hearts,
			scale: { from: 3.2, to: 2 },
			duration: 300,
			ease: 'Back.easeOut',
		})
	}

	setScore(n: number): void {
		this.targetScore = n
	}

	setClock(ms: number): void {
		const s = Math.floor(ms / 1000)
		this.clock.setText(
			`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`,
		)
	}

	/** Endless: the speed the wave currently demands. */
	setPace(level: number, wpm: number, streak: number, shield: boolean): void {
		this.chargeT?.setText(
			[
				streak >= 3 && `PERFECT ×${streak}`,
				streak >= 5 && '+15%',
				shield && 'SHIELD',
			]
				.filter(Boolean)
				.join('  ·  '),
		)
		this.levelT?.setText(`LV ${level}  ·  PACE ${wpm} WPM`)
	}

	setStats(combo: number, wpm: number, acc: number): void {
		this.comboT.setText(combo >= 2 ? `x${combo} COMBO` : '')
		this.wpmT.setText(wpm > 0 ? `${wpm} WPM  ·  ${acc}%` : '')
	}

	punchCombo(): void {
		this.scene.tweens.add({
			targets: this.comboT,
			scale: { from: 1.4, to: 1 },
			duration: 220,
			ease: 'Back.easeOut',
		})
	}

	/** Five pips toward the next shield; the last one glows when it is next. */
	setCharge(streak: number): void {
		if (!this.opts.versus || !this.chargeT) return
		const n = VERSUS.chainForShield
		const into = streak % n
		const g = this.pips.clear()
		const size = 14
		const gap = 10
		const x0 = 640 - (n * size + (n - 1) * gap) / 2
		for (let i = 0; i < n; i++) {
			const cx = x0 + i * (size + gap) + size / 2
			const cy = 44
			const filled = i < into
			const next = i === into
			g.fillStyle(filled ? COLORS.wave : 0x241d3d, 1)
			g.lineStyle(2, next ? COLORS.sent : filled ? 0xffffff : 0x4a4566, 1)
			g.beginPath()
			g.moveTo(cx, cy - size / 2)
			g.lineTo(cx + size / 2, cy)
			g.lineTo(cx, cy + size / 2)
			g.lineTo(cx - size / 2, cy)
			g.closePath()
			g.fillPath()
			g.strokePath()
		}
		this.chargeT.setText(
			into === n - 1
				? 'NEXT FLAWLESS SENDS A SHIELD'
				: 'FLAWLESS WORDS ATTACK',
		)
		this.chargeT.setColor(into === n - 1 ? hex(COLORS.sent) : MUTED)
	}

	// ---------------------------------------------------------------- rival

	setRivalLives(n: number): void {
		this.rivalHearts.forEach((h, i) =>
			h.setTexture(i < n ? 'sc_heart' : 'sc_heart_empty'),
		)
	}

	setRivalTyping(word: string, caret: number): void {
		if (!this.rivalWord || !this.rivalWordDone || !this.rivalBox) return
		const done = word.slice(0, caret)
		const rest = word.slice(caret)
		this.rivalWordDone.setText(done)
		this.rivalWord.setText(rest)
		// Text width includes the stroke; overlap it so the halves read as one word.
		const stroke = this.rivalWord.style.strokeThickness
		const doneW = done ? this.rivalWordDone.width - stroke : 0
		const total = doneW + this.rivalWord.width
		const x = 1240 - total
		this.rivalWordDone.setX(x)
		this.rivalWord.setX(x + doneW)
		this.rivalBox.setVisible(word.length > 0).setSize(total + 24, 30)
	}

	setRivalWpm(wpm: number): void {
		this.rivalWpm?.setText(wpm > 0 ? `${wpm} WPM` : '')
	}

	/** Where the player's attacks land: the rival's hearts. */
	get rivalAnchor(): { x: number; y: number } {
		return { x: 1200, y: 46 }
	}

	/** Where the n-th queued inbound attack waits. */
	inboundAnchor(i = 0): { x: number; y: number } {
		return { x: 1232 - i * 40, y: 138 }
	}

	pulseRival(color: number): void {
		const targets = this.rivalHearts
		this.scene.tweens.add({
			targets,
			scale: { from: 3, to: 2 },
			duration: 260,
			ease: 'Back.easeOut',
		})
		for (const h of targets) {
			h.setTint(color)
			this.scene.time.delayedCall(240, () => h.clearTint())
		}
	}

	/** The queue of attacks on their way in, each with a countdown ring. */
	setInbound(items: InboundChip[]): void {
		const g = this.inbound.clear()
		const shown = items.slice(0, 6)
		while (this.inboundGlyphs.length < shown.length) {
			this.inboundGlyphs.push(
				this.track(
					this.scene.add
						.text(0, 0, '', {
							fontFamily: 'Silkscreen',
							fontSize: '13px',
							color: '#ffffff',
						})
						.setOrigin(0.5)
						.setDepth(DEPTH + 1),
				),
			)
		}
		this.inboundGlyphs.forEach((t, i) => t.setVisible(i < shown.length))
		shown.forEach((it, i) => {
			const { x, y } = this.inboundAnchor(i)
			const frac = Math.max(
				0,
				Math.min(1, it.msLeft / VERSUS.inboundDelayMs),
			)
			g.fillStyle(COLORS.sent, 0.25)
			g.fillCircle(x, y, 18)
			g.fillStyle(0x1a0b20, 1)
			g.fillCircle(x, y, 13)
			g.lineStyle(3, COLORS.sent, 1)
			g.beginPath()
			g.arc(
				x,
				y,
				15,
				-Math.PI / 2,
				-Math.PI / 2 + Math.PI * 2 * frac,
				false,
			)
			g.strokePath()
			this.inboundGlyphs[i]
				.setPosition(x, y + 1)
				.setText(SEND_GLYPH[it.kind])
		})
		if (items.length > 0 && this.opts.versus) {
			const last = this.inboundAnchor(Math.min(items.length, 6))
			g.fillStyle(COLORS.sent, 1)
			// A small arrow pointing down into the field: these are coming.
			g.fillTriangle(
				last.x + 8,
				last.y - 6,
				last.x + 16,
				last.y - 6,
				last.x + 12,
				last.y,
			)
		}
	}

	// -------------------------------------------------------------- messages

	/** A short message that rises from under the band and fades. */
	toast(text: string, color: number): void {
		const t = this.scene.add
			.text(640, 128, text, {
				fontFamily: 'Silkscreen',
				fontSize: '18px',
				color: hex(color),
				stroke: '#0a0818',
				strokeThickness: 4,
			})
			.setOrigin(0.5)
			.setDepth(DEPTH + 2)
		for (const o of this.toasts) o.y += 26
		this.toasts.unshift(t)
		this.scene.tweens.add({
			targets: t,
			scale: { from: 1.3, to: 1 },
			duration: 180,
			ease: 'Back.easeOut',
		})
		this.scene.tweens.add({
			targets: t,
			alpha: 0,
			delay: 1500,
			duration: 400,
			onComplete: () => {
				this.toasts.splice(this.toasts.indexOf(t), 1)
				t.destroy()
			},
		})
	}

	hint(text: string | null): void {
		if (text === null) {
			this.scene.tweens.add({
				targets: this.hintT,
				alpha: 0,
				duration: 500,
			})
			return
		}
		this.hintT.setText(text).setAlpha(1)
	}

	// -------------------------------------------------------------- per frame

	update(deltaMs: number): void {
		if (this.shownScore === this.targetScore) return
		const step = Math.max(
			1,
			Math.ceil(
				(this.targetScore - this.shownScore) *
					Math.min(1, deltaMs / 120),
			),
		)
		this.shownScore = Math.min(this.targetScore, this.shownScore + step)
		if (this.opts.versus) {
			this.score.setText(this.shownScore.toLocaleString())
			return
		}
		this.score.setText(pad(this.shownScore))
		if (this.shownScore > this.best && this.best > 0 && !this.beatBest) {
			this.beatBest = true
			this.toast('NEW HIGH SCORE!', COLORS.gold)
			this.hi?.setColor(hex(COLORS.gold))
		}
		if (this.beatBest) {
			this.best = this.shownScore
			this.hi?.setText(`HI ${pad(this.best)}`)
		}
	}

	destroy(): void {
		for (const o of this.objs) o.destroy()
		for (const t of this.toasts) t.destroy()
		this.objs.length = 0
		this.toasts.length = 0
	}
}
