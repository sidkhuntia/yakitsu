import Phaser from 'phaser'
import { COLORS } from './EnemyView'

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`
const MUTED = '#a59bd0'

export interface RunSummary {
	title: string
	titleColor: number
	/** The big number: the score. */
	score: number
	/** Under the score: "NEW HIGH SCORE!" or "HI 001240". */
	scoreNote: string
	scoreNoteColor: number
	stats: [label: string, value: string][]
	/** The key prompt for going again, e.g. "SPACE  run again". */
	againLabel: string
	again: () => void
	menu: () => void
}

/**
 * The end-of-run card. Keyboard first, like an arcade cabinet: Space or Enter
 * goes again, Esc returns to the menu. A short guard stops the last keystroke of
 * the run from skipping the card.
 */
export class RunOverlay extends Phaser.GameObjects.Container {
	private armed = false
	private done = false
	private readonly onKey = (e: KeyboardEvent): void => {
		if (!this.armed || this.done) return
		if (e.key === ' ' || e.key === 'Enter') {
			e.preventDefault()
			this.finish(this.summary.again)
		} else if (e.key === 'Escape') {
			this.finish(this.summary.menu)
		}
	}

	constructor(
		scene: Phaser.Scene,
		private readonly summary: RunSummary,
	) {
		super(scene, 0, 0)
		const add = scene.add
		const dim = add.rectangle(0, 0, 1280, 720, 0x05040c, 0.72).setOrigin(0)
		const card = add
			.rectangle(640, 372, 760, 430, 0x0d0a1c, 0.94)
			.setStrokeStyle(4, summary.titleColor, 0.9)
		const inner = add
			.rectangle(640, 372, 744, 414)
			.setStrokeStyle(2, 0x2c2550, 1)
		const title = add
			.text(640, 214, summary.title, {
				fontFamily: 'Silkscreen',
				fontSize: '64px',
				color: hex(summary.titleColor),
				stroke: '#05040c',
				strokeThickness: 10,
			})
			.setOrigin(0.5)
		const score = add
			.text(640, 300, String(summary.score).padStart(6, '0'), {
				fontFamily: 'Silkscreen',
				fontSize: '54px',
				color: '#ffffff',
			})
			.setOrigin(0.5)
		const note = add
			.text(640, 348, summary.scoreNote, {
				fontFamily: 'Silkscreen',
				fontSize: '16px',
				color: hex(summary.scoreNoteColor),
			})
			.setOrigin(0.5)
		this.add([dim, card, inner, title, score, note])

		const n = summary.stats.length
		const colW = 680 / n
		summary.stats.forEach(([label, value], i) => {
			const x = 640 - 340 + colW * (i + 0.5)
			this.add(
				add
					.text(x, 400, label, {
						fontFamily: 'Silkscreen',
						fontSize: '11px',
						color: MUTED,
					})
					.setOrigin(0.5),
			)
			this.add(
				add
					.text(x, 428, value, {
						fontFamily: 'Silkscreen',
						fontSize: '24px',
						color: '#ffffff',
					})
					.setOrigin(0.5),
			)
		})

		const again = this.button(
			560,
			520,
			summary.againLabel,
			COLORS.wave,
			() => this.finish(summary.again),
		)
		this.button(810, 520, 'ESC  menu', 0x6b6390, () =>
			this.finish(summary.menu),
		)
		scene.tweens.add({
			targets: again,
			alpha: 0.55,
			duration: 520,
			yoyo: true,
			repeat: -1,
		})

		this.setAlpha(0)
		scene.tweens.add({ targets: this, alpha: 1, duration: 220 })
		title.setScale(1.6)
		scene.tweens.add({
			targets: title,
			scale: 1,
			duration: 360,
			ease: 'Back.easeOut',
		})

		scene.add.existing(this)
		this.setDepth(100)
		scene.time.delayedCall(550, () => (this.armed = true))
		window.addEventListener('keydown', this.onKey)
		this.once(Phaser.GameObjects.Events.DESTROY, () =>
			window.removeEventListener('keydown', this.onKey),
		)
	}

	private button(
		x: number,
		y: number,
		label: string,
		color: number,
		onClick: () => void,
	): Phaser.GameObjects.Text {
		const t = this.scene.add
			.text(x, y, label, {
				fontFamily: 'Silkscreen',
				fontSize: '20px',
				color: hex(color),
				backgroundColor: '#0a0818',
				padding: { x: 16, y: 10 },
			})
			.setOrigin(0.5)
			.setInteractive({ useHandCursor: true })
		t.on('pointerdown', () => {
			if (this.armed) onClick()
		})
		this.add(t)
		return t
	}

	private finish(next: () => void): void {
		if (this.done) return
		this.done = true
		window.removeEventListener('keydown', this.onKey)
		next()
	}
}
