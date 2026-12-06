import Phaser from 'phaser'
import type { CharState } from '../typingEngine'
import type { SendKind } from '../versus/sendRules'
import { VERSUS } from '../tuning'
import { bodyFont } from '../font'
import { COLORS } from './EnemyView'

export interface HordeLayout {
	versus: boolean
	/** Width of the player's own board. */
	boardW: number
	lanesTop: number
	laneH: number
	/** Top of the lower panels. */
	panelTop: number
}

export const LAYOUT_SOLO: HordeLayout = {
	versus: false,
	boardW: 1280,
	lanesTop: 62,
	laneH: 104,
	panelTop: 484,
}

export const LAYOUT_VERSUS: HordeLayout = {
	versus: true,
	boardW: 900,
	lanesTop: 62,
	laneH: 104,
	panelTop: 484,
}

const MUTED = '#a3aedb'
const PANEL = 0x131a33
const PANEL_EDGE = 0x2c3a70
const DEPTH = 40

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

const SEND_LABEL: Record<SendKind, string> = {
	swarm: 'SWARM',
	shield: 'SHIELD',
	scramble: 'SCRAMBLE',
}

export interface InboundChip {
	kind: SendKind
	msLeft: number
}

/**
 * A word drawn letter by letter so each character can be coloured as it is
 * typed. Rebuilt only when the word changes, recoloured otherwise.
 */
class WordLine extends Phaser.GameObjects.Container {
	private chars: Phaser.GameObjects.Text[] = []
	private widths: number[] = []
	private word = ''
	private readonly caret: Phaser.GameObjects.Rectangle

	constructor(
		scene: Phaser.Scene,
		x: number,
		y: number,
		private readonly size: number,
		private readonly typedColor: string,
		caretColor: number,
	) {
		super(scene, x, y)
		this.caret = scene.add
			.rectangle(0, size * 0.78, 10, Math.max(3, size / 14), caretColor)
			.setOrigin(0, 0.5)
			.setVisible(false)
		this.add(this.caret)
		scene.add.existing(this)
	}

	set(
		word: string,
		caret: number,
		states: readonly CharState[] | null,
		showCaret: boolean,
	): void {
		if (word !== this.word) this.rebuild(word)
		this.chars.forEach((t, i) => {
			const s = states ? states[i] : i < caret ? 'correct' : 'pending'
			t.setColor(
				s === 'correct'
					? this.typedColor
					: s === 'wrong'
						? '#ff5252'
						: '#ffffff',
			)
		})
		const on = showCaret && caret < this.word.length
		this.caret.setVisible(on)
		if (on) {
			const before = this.widths
				.slice(0, caret)
				.reduce((a, b) => a + b, 0)
			this.caret.setPosition(before, this.size * 0.78)
			this.caret.setSize(this.widths[caret] - 2, this.caret.height)
		}
	}

	private rebuild(word: string): void {
		this.word = word
		for (const c of this.chars) c.destroy()
		this.chars = []
		this.widths = []
		const style = {
			fontFamily: bodyFont(),
			fontSize: `${this.size}px`,
			color: '#ffffff',
		}
		let x = 0
		for (const ch of word) {
			const t = this.scene.add.text(x, 0, ch, style).setOrigin(0, 0.5)
			this.chars.push(t)
			this.widths.push(t.width + 2)
			x += t.width + 2
		}
		this.add(this.chars)
	}

	get pixelWidth(): number {
		return this.widths.reduce((a, b) => a + b, 0)
	}
}

/**
 * Everything drawn around the lanes: lives, score, the target word, send
 * charge, the inbound queue, the rival's panel and the live feed.
 */
export class HordeHud {
	private readonly objs: Phaser.GameObjects.GameObject[] = []
	private readonly lifePips: Phaser.GameObjects.Rectangle[] = []
	private readonly rivalPips: Phaser.GameObjects.Rectangle[] = []
	private readonly score: Phaser.GameObjects.Text
	private readonly clock: Phaser.GameObjects.Text
	private readonly comboT: Phaser.GameObjects.Text
	private readonly wpmT: Phaser.GameObjects.Text
	private readonly accT: Phaser.GameObjects.Text
	private readonly targetLabel: Phaser.GameObjects.Text
	private readonly hint: Phaser.GameObjects.Text
	private readonly big: WordLine
	private chargeFill?: Phaser.GameObjects.Rectangle
	private chargeLabel?: Phaser.GameObjects.Text
	private chargeNext?: Phaser.GameObjects.Text

	private inboundBg?: Phaser.GameObjects.Rectangle
	private inboundChips: Phaser.GameObjects.GameObject[] = []

	private rivalWord?: WordLine
	private rivalLane?: Phaser.GameObjects.Text
	private rivalWpm?: Phaser.GameObjects.Text
	private rivalStats?: Phaser.GameObjects.Text
	private rivalPanel?: Phaser.GameObjects.Rectangle
	private feedLines: Phaser.GameObjects.Text[] = []
	private feedItems: { text: string; color: string }[] = []

	private shownScore = 0
	private targetScore = 0

	constructor(
		private readonly scene: Phaser.Scene,
		private readonly layout: HordeLayout,
		opts: {
			maxLives: number
			label: string
			accent: number
			opponentName: string
			roomCode?: string
		},
	) {
		const L = layout
		const font = (size: number, color = '#ffffff') => ({
			fontFamily: 'Retro Font',
			fontSize: `${size}px`,
			color,
		})
		const text = (
			x: number,
			y: number,
			s: string,
			size: number,
			color = '#ffffff',
			ox = 0,
			oy = 0,
		): Phaser.GameObjects.Text =>
			this.track(
				scene.add
					.text(x, y, s, font(size, color))
					.setOrigin(ox, oy)
					.setDepth(DEPTH),
			)

		// ---- top bar
		this.track(
			scene.add
				.rectangle(0, 0, 1280, L.lanesTop - 6, 0x080c1a, 0.88)
				.setOrigin(0)
				.setDepth(DEPTH - 1),
		)
		text(20, 28, 'YOU', 16, hex(COLORS.wave), 0, 0.5)
		for (let i = 0; i < opts.maxLives; i++) {
			this.lifePips.push(
				this.track(
					scene.add
						.rectangle(84 + i * 22, 28, 16, 16, COLORS.bad)
						.setDepth(DEPTH),
				),
			)
		}
		this.score = text(
			84 + opts.maxLives * 22 + 20,
			28,
			'0',
			20,
			'#ffffff',
			0,
			0.5,
		)
		this.clock = text(L.boardW / 2, 28, '00:00', 16, MUTED, 0.5, 0.5)
		text(
			L.versus ? 1264 : L.boardW - 16,
			28,
			L.versus && opts.roomCode
				? `${opts.roomCode}  ·  ${opts.label}`
				: opts.label,
			13,
			hex(opts.accent),
			1,
			0.5,
		)

		// ---- target panel
		const panelH = 708 - L.panelTop
		const panelW = L.boardW - 24
		this.track(
			scene.add
				.rectangle(12, L.panelTop, panelW, panelH, PANEL, 0.96)
				.setOrigin(0)
				.setStrokeStyle(3, PANEL_EDGE)
				.setDepth(DEPTH - 1),
		)
		this.targetLabel = text(32, L.panelTop + 20, '', 12, MUTED)
		this.big = new WordLine(
			scene,
			32,
			L.panelTop + 72,
			58,
			'#00e676',
			COLORS.wave,
		).setDepth(DEPTH)
		this.track(this.big)
		this.hint = text(32, L.panelTop + 72, '', 16, MUTED, 0, 0.5)

		const sx = L.boardW - 40
		for (const [i, label] of ['COMBO', 'WPM', 'ACC'].entries()) {
			text(sx - (2 - i) * 100, L.panelTop + 20, label, 11, MUTED, 1)
		}
		this.comboT = text(sx - 200, L.panelTop + 38, 'x0', 26, '#ffb300', 1)
		this.wpmT = text(sx - 100, L.panelTop + 38, '0', 26, '#ffffff', 1)
		this.accT = text(sx, L.panelTop + 38, '100%', 26, '#ffffff', 1)

		if (L.versus) this.buildCharge()
		else
			text(
				32,
				L.panelTop + panelH - 26,
				'Type the first letter of any monster to lock it.  Backspace fixes a typo.  Esc pauses.',
				13,
				MUTED,
			)

		if (L.versus) this.buildVersusPanels(opts.opponentName)
		this.setLives(opts.maxLives)
	}

	private track<T extends Phaser.GameObjects.GameObject>(o: T): T {
		this.objs.push(o)
		return o
	}

	// -------------------------------------------------------- versus panels

	private buildCharge(): void {
		const L = this.layout
		const y = L.panelTop + 140
		const w = L.boardW - 24 - 40
		this.chargeLabel = this.track(
			this.scene.add
				.text(32, y, '', {
					fontFamily: 'Retro Font',
					fontSize: '12px',
					color: MUTED,
				})
				.setDepth(DEPTH),
		)
		this.chargeNext = this.track(
			this.scene.add
				.text(32 + w, y, '', {
					fontFamily: 'Retro Font',
					fontSize: '12px',
					color: hex(COLORS.wave),
				})
				.setOrigin(1, 0)
				.setDepth(DEPTH),
		)
		this.track(
			this.scene.add
				.rectangle(32, y + 26, w, 16, COLORS.ink)
				.setOrigin(0)
				.setStrokeStyle(2, PANEL_EDGE)
				.setDepth(DEPTH),
		)
		this.chargeFill = this.track(
			this.scene.add
				.rectangle(34, y + 28, 0, 12, COLORS.wave)
				.setOrigin(0)
				.setDepth(DEPTH),
		)
		this.track(
			this.scene.add
				.text(
					32,
					L.panelTop + 194,
					'Flawless 4+ letter word = SWARM    5 flawless in a row = SHIELD    8+ letters = SCRAMBLE',
					{
						fontFamily: 'Retro Font',
						fontSize: '12px',
						color: MUTED,
					},
				)
				.setDepth(DEPTH),
		)
	}

	private buildVersusPanels(opponent: string): void {
		const L = this.layout
		const x = L.boardW + 4
		const w = 1280 - x - 12
		const laneBottom = L.lanesTop + L.laneH * VERSUS.lanes
		const add = this.scene.add

		// Inbound strip, on the right edge of the player's board.
		this.inboundBg = this.track(
			add
				.rectangle(
					L.boardW - 116,
					L.lanesTop,
					116,
					laneBottom - L.lanesTop,
					PANEL,
					0.9,
				)
				.setOrigin(0)
				.setStrokeStyle(2, PANEL_EDGE)
				.setDepth(DEPTH - 2),
		)
		this.track(
			add
				.text(L.boardW - 58, L.lanesTop + 10, 'INBOUND', {
					fontFamily: 'Retro Font',
					fontSize: '12px',
					color: hex(COLORS.sent),
				})
				.setOrigin(0.5, 0)
				.setDepth(DEPTH),
		)

		// Rival panel.
		this.rivalPanel = this.track(
			add
				.rectangle(
					x,
					L.lanesTop,
					w,
					laneBottom - L.lanesTop,
					PANEL,
					0.96,
				)
				.setOrigin(0)
				.setStrokeStyle(3, COLORS.gold)
				.setDepth(DEPTH - 1),
		)
		this.track(
			add
				.text(x + 16, L.lanesTop + 16, opponent.toUpperCase(), {
					fontFamily: 'Retro Font',
					fontSize: '18px',
					color: hex(COLORS.gold),
				})
				.setDepth(DEPTH),
		)
		this.rivalWpm = this.track(
			add
				.text(x + w - 16, L.lanesTop + 20, '', {
					fontFamily: 'Retro Font',
					fontSize: '13px',
					color: MUTED,
				})
				.setOrigin(1, 0)
				.setDepth(DEPTH),
		)
		this.track(
			add
				.text(x + 16, L.lanesTop + 96, 'IS TYPING', {
					fontFamily: 'Retro Font',
					fontSize: '11px',
					color: MUTED,
				})
				.setDepth(DEPTH),
		)
		this.rivalLane = this.track(
			add
				.text(x + w - 16, L.lanesTop + 96, '', {
					fontFamily: 'Retro Font',
					fontSize: '11px',
					color: MUTED,
				})
				.setOrigin(1, 0)
				.setDepth(DEPTH),
		)
		this.rivalWord = new WordLine(
			this.scene,
			x + 16,
			L.lanesTop + 148,
			36,
			hex(COLORS.gold),
			COLORS.gold,
		).setDepth(DEPTH)
		this.track(this.rivalWord)
		this.rivalStats = this.track(
			add
				.text(x + 16, laneBottom - 30, '', {
					fontFamily: 'Retro Font',
					fontSize: '12px',
					color: MUTED,
				})
				.setDepth(DEPTH),
		)

		// Live feed.
		const fy = L.panelTop
		this.track(
			add
				.rectangle(x, fy, w, 708 - fy, PANEL, 0.96)
				.setOrigin(0)
				.setStrokeStyle(3, PANEL_EDGE)
				.setDepth(DEPTH - 1),
		)
		this.track(
			add
				.text(x + 16, fy + 16, 'LIVE FEED', {
					fontFamily: 'Retro Font',
					fontSize: '12px',
					color: MUTED,
				})
				.setDepth(DEPTH),
		)
		for (let i = 0; i < 6; i++) {
			this.feedLines.push(
				this.track(
					add
						.text(x + 16, fy + 46 + i * 34, '', {
							fontFamily: 'Retro Font',
							fontSize: '13px',
							color: '#ffffff',
							wordWrap: { width: w - 32 },
						})
						.setDepth(DEPTH),
				),
			)
		}
		this.setRivalLives(0, 0)
	}

	// --------------------------------------------------------------- setters

	setLives(n: number): void {
		this.lifePips.forEach((p, i) =>
			p.setFillStyle(i < n ? COLORS.bad : PANEL_EDGE),
		)
	}

	punchLives(): void {
		this.scene.tweens.add({
			targets: this.lifePips,
			scale: { from: 1.7, to: 1 },
			duration: 260,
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

	setStats(combo: number, wpm: number, acc: number): void {
		this.comboT.setText(`x${combo}`)
		this.wpmT.setText(String(wpm))
		this.accT.setText(`${acc}%`)
	}

	punchCombo(): void {
		this.scene.tweens.add({
			targets: this.comboT,
			scale: { from: 1.35, to: 1 },
			duration: 200,
			ease: 'Back.easeOut',
		})
	}

	/** Show what the player is currently typing, or a prompt when idle. */
	setTarget(
		word: string | null,
		caret: number,
		states: readonly CharState[] | null,
		lane: number,
	): void {
		if (!word) {
			this.targetLabel.setText('NO TARGET')
			this.big.setVisible(false)
			this.hint
				.setText('Type the first letter of a monster to lock it')
				.setVisible(true)
			return
		}
		this.targetLabel.setText(`TARGET LOCKED  ·  LANE ${lane + 1}`)
		this.hint.setVisible(false)
		this.big.setVisible(true)
		this.big.set(word, caret, states, true)
	}

	/** Charge toward the next shield: the flawless streak within a cycle of N. */
	setCharge(streak: number): void {
		if (!this.chargeFill || !this.chargeLabel || !this.chargeNext) return
		const n = VERSUS.chainForShield
		const into = streak % n
		this.chargeLabel.setText(
			`SEND CHARGE  ·  ${into} of ${n} flawless words`,
		)
		this.chargeNext.setText(
			into === n - 1 ? 'next flawless: SHIELD' : 'next flawless: SWARM',
		)
		const full = this.layout.boardW - 24 - 40 - 4
		this.scene.tweens.add({
			targets: this.chargeFill,
			width: (into / n) * full,
			duration: 140,
		})
	}

	/** Redraw the inbound queue. Cheap: at most a handful of chips. */
	setInbound(items: InboundChip[]): void {
		if (!this.inboundBg) return
		for (const o of this.inboundChips) o.destroy()
		this.inboundChips = []
		const L = this.layout
		const x = L.boardW - 110
		items.slice(0, 4).forEach((it, i) => {
			const y = L.lanesTop + 38 + i * 84
			const frac = Math.max(
				0,
				Math.min(1, it.msLeft / VERSUS.inboundDelayMs),
			)
			const add = this.scene.add
			this.inboundChips.push(
				add
					.rectangle(x, y, 104, 74, COLORS.ink, 0.9)
					.setOrigin(0)
					.setStrokeStyle(2, COLORS.sent)
					.setDepth(DEPTH),
				add
					.text(x + 8, y + 8, SEND_LABEL[it.kind], {
						fontFamily: 'Retro Font',
						fontSize: '13px',
						color: '#ffffff',
					})
					.setDepth(DEPTH),
				add
					.text(x + 8, y + 30, `${(it.msLeft / 1000).toFixed(1)}s`, {
						fontFamily: 'Retro Font',
						fontSize: '12px',
						color: MUTED,
					})
					.setDepth(DEPTH),
				add
					.rectangle(x + 8, y + 54, 88, 6, PANEL_EDGE)
					.setOrigin(0)
					.setDepth(DEPTH),
				add
					.rectangle(x + 8, y + 54, 88 * frac, 6, COLORS.sent)
					.setOrigin(0)
					.setDepth(DEPTH),
			)
		})
		if (items.length > 4) {
			this.inboundChips.push(
				this.scene.add
					.text(
						L.boardW - 58,
						L.lanesTop + 38 + 4 * 84 - 6,
						`+${items.length - 4} more`,
						{
							fontFamily: 'Retro Font',
							fontSize: '11px',
							color: hex(COLORS.sent),
						},
					)
					.setOrigin(0.5, 0)
					.setDepth(DEPTH),
			)
		}
	}

	// ---------------------------------------------------------------- rival

	setRivalLives(n: number, max: number): void {
		const L = this.layout
		const x = L.boardW + 4 + 16
		if (this.rivalPips.length !== max) {
			for (const p of this.rivalPips) p.destroy()
			this.rivalPips.length = 0
			for (let i = 0; i < max; i++) {
				this.rivalPips.push(
					this.track(
						this.scene.add
							.rectangle(
								x + i * 20,
								L.lanesTop + 56,
								14,
								14,
								COLORS.bad,
							)
							.setOrigin(0)
							.setDepth(DEPTH),
					),
				)
			}
		}
		this.rivalPips.forEach((p, i) =>
			p.setFillStyle(i < n ? COLORS.bad : PANEL_EDGE),
		)
	}

	setRivalTyping(word: string, caret: number, lane: number): void {
		if (!this.rivalWord || !this.rivalLane) return
		this.rivalLane.setText(lane >= 0 ? `LANE ${lane + 1}` : '')
		this.rivalWord.set(word, caret, null, false)
	}

	setRivalWpm(wpm: number): void {
		this.rivalWpm?.setText(wpm > 0 ? `~${wpm} WPM` : '')
	}

	setRivalStats(sent: number, blocked: number): void {
		this.rivalStats?.setText(`SENT ${sent}   ·   YOU BLOCKED ${blocked}`)
	}

	/** Where the player's projectiles should land. */
	get rivalAnchor(): { x: number; y: number } {
		const L = this.layout
		return { x: L.boardW + 4 + 176, y: L.lanesTop + 160 }
	}

	/** Where the rival's projectiles should appear from. */
	get inboundAnchor(): { x: number; y: number } {
		const L = this.layout
		return { x: L.boardW - 58, y: L.lanesTop + 40 }
	}

	pulseRival(color: number): void {
		const panel = this.rivalPanel
		if (!panel) return
		panel.setStrokeStyle(3, color)
		this.scene.time.delayedCall(220, () =>
			panel.setStrokeStyle(3, COLORS.gold),
		)
		this.scene.tweens.add({
			targets: panel,
			alpha: { from: 0.7, to: 1 },
			duration: 220,
		})
	}

	feed(text: string, color: number): void {
		this.feedItems.unshift({ text, color: hex(color) })
		this.feedItems.length = Math.min(
			this.feedItems.length,
			this.feedLines.length,
		)
		this.feedLines.forEach((l, i) => {
			const it = this.feedItems[i]
			l.setText(it?.text ?? '')
			l.setColor(it?.color ?? '#ffffff')
			l.setAlpha(1 - i * 0.12)
		})
	}

	// -------------------------------------------------------------- per frame

	update(deltaMs: number): void {
		if (this.shownScore !== this.targetScore) {
			const step = Math.max(
				1,
				Math.ceil(
					(this.targetScore - this.shownScore) *
						Math.min(1, deltaMs / 120),
				),
			)
			this.shownScore = Math.min(this.targetScore, this.shownScore + step)
			this.score.setText(this.shownScore.toLocaleString())
		}
	}

	setVisible(v: boolean): void {
		for (const o of this.objs) {
			;(o as unknown as { setVisible(v: boolean): void }).setVisible(v)
		}
	}

	destroy(): void {
		for (const o of this.objs) o.destroy()
		for (const o of this.inboundChips) o.destroy()
		this.objs.length = 0
		this.inboundChips = []
	}
}
