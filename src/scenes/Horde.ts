import Phaser from 'phaser'
import { Arena, type ArenaEvent, type Enemy } from '../systems/versus/arena'
import type { SendKind } from '../systems/versus/sendRules'
import { EnemyView, COLORS, ensureHordeAnims } from '../systems/horde/EnemyView'
import {
	HordeHud,
	LAYOUT_SOLO,
	LAYOUT_VERSUS,
	type HordeLayout,
} from '../systems/horde/HordeHud'
import { Juice } from '../systems/Juice'
import { Fx } from '../systems/horde/Fx'
import { SettingsModal } from '../systems/SettingsModal'
import { GameOverModal, type GameOverSummary } from '../systems/GameOverModal'
import { loadData, type Settings } from '../systems/persistence'
import { DIFFICULTIES, TUNING, VERSUS } from '../systems/tuning'
import type { MatchConfig, MatchLink } from '../net/link'
import type { PeerMsg } from '../net/protocol'

type Phase = 'countdown' | 'running' | 'over'

/** Parallax layers, far to near. */
const BG_LAYERS = [11, 8, 5, 3, 2]
const AVATAR_FRAME = 180
const HERO_X = 96
const DEADLINE_X = 175
/** How often the typing progress is sent to the opponent. */
const TYPING_SEND_MS = 90

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

/**
 * The horde: several monsters on four lanes, typed in any order.
 *
 * Runs solo, or against an opponent through a `MatchLink` (a friend over a
 * WebSocket, or a practice bot). The scene is only presentation and input;
 * every rule lives in `Arena`.
 */
export default class Horde extends Phaser.Scene {
	private cfg!: MatchConfig
	private layout!: HordeLayout
	private arena!: Arena
	private hud!: HordeHud
	private juice!: Juice
	private particles!: Fx
	private settings!: Settings
	private link: MatchLink | null = null

	private views = new Map<number, EnemyView>()
	private hero!: Phaser.GameObjects.Sprite
	private heroHome = 0
	private laneHighlight!: Phaser.GameObjects.Rectangle
	private vignette!: Phaser.GameObjects.Image
	private bgLayers: Phaser.GameObjects.TileSprite[] = []

	private phase: Phase = 'countdown'
	private paused = false
	private settingsOpen = false
	private countdownLabel?: Phaser.GameObjects.Text
	private audioUnlocked = false

	private lastTyping = ''
	private lastTypingAt = 0
	private hudTick = 0

	private rival = {
		lives: 0,
		maxLives: 0,
		chars: 0,
		lastWord: '',
		lastCaret: 0,
		startedAt: 0,
	}
	private sentCount = 0
	private blockedCount = 0

	private bgMusic?: Phaser.Sound.BaseSound
	private sfx: Record<string, Phaser.Sound.BaseSound> = {}

	constructor() {
		super('Horde')
	}

	init(): void {
		this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.shutdown, this)
	}

	// ------------------------------------------------------------------ setup

	preload(): void {
		for (const n of BG_LAYERS) {
			const key = `layer_${String(n).padStart(4, '0')}`
			if (!this.textures.exists(key)) {
				this.load.image(
					key,
					`assets/background/${key.replace('layer', 'Layer')}.png`,
				)
			}
		}
		if (!this.textures.exists('avatar_hit')) {
			this.load.spritesheet(
				'avatar_hit',
				'assets/character/Take Hit.png',
				{
					frameWidth: AVATAR_FRAME,
					frameHeight: AVATAR_FRAME,
				},
			)
		}
		if (!this.textures.exists('avatar_death')) {
			this.load.spritesheet(
				'avatar_death',
				'assets/character/Death.png',
				{
					frameWidth: AVATAR_FRAME,
					frameHeight: AVATAR_FRAME,
				},
			)
		}
	}

	create(): void {
		const cfg = this.registry.get('match') as MatchConfig | undefined
		this.cfg = cfg ?? {
			mode: 'solo',
			seed: (Math.random() * 0xffffffff) >>> 0,
			difficulty: 'medium',
			playerIndex: 0,
			opponentName: 'Rival',
			countdownMs: 3000,
			link: null,
		}
		this.link = this.cfg.link
		this.layout = this.cfg.mode === 'versus' ? LAYOUT_VERSUS : LAYOUT_SOLO
		const difficulty =
			DIFFICULTIES[this.cfg.difficulty] ?? DIFFICULTIES.medium

		this.settings = loadData().settings
		this.arena = new Arena({
			seed: this.cfg.seed,
			playerIndex: this.cfg.playerIndex,
			difficulty,
			// A live match is only fair if both boards are the same, so assist is
			// off unless the room agreed to a handicap.
			assistLevel:
				this.cfg.mode === 'versus' && !this.cfg.handicap
					? 1
					: this.settings.assistLevel,
			thesaurus: window.THESAURUS,
		})
		this.views.clear()
		this.rival = {
			lives: difficulty.lives,
			maxLives: difficulty.lives,
			chars: 0,
			lastWord: '',
			lastCaret: 0,
			startedAt: 0,
		}
		this.sentCount = 0
		this.blockedCount = 0

		this.juice = new Juice(this, this.settings.screenShake)
		this.particles = new Fx(this)
		ensureHordeAnims(this)

		this.cameras.main.setBackgroundColor('#0a0f16')
		this.buildBackdrop()
		this.buildLanes()
		this.buildHero()
		this.buildVignette()

		this.hud = new HordeHud(this, this.layout, {
			maxLives: difficulty.lives,
			label: this.cfg.mode === 'versus' ? 'SABOTAGE' : 'HORDE',
			accent: difficulty.color,
			opponentName: this.cfg.opponentName,
		})
		this.hud.setTarget(null, 0, null, 0)
		this.hud.setCharge(0)
		this.hud.setRivalLives(this.rival.lives, this.rival.maxLives)
		this.hud.setRivalStats(0, 0)

		this.game.events.on('yk-autopause', this.onAutoPause, this)
		this.wireLink()
		this.setupAudio()
		this.bindInput()
		this.startCountdown()

		this.phase = 'countdown'
		this.paused = false
		this.settingsOpen = false

		if (import.meta.env.DEV) {
			;(window as unknown as Record<string, unknown>).__horde = this
		}
	}

	/** Dev/test handle: the live arena. */
	get debugArena(): Arena {
		return this.arena
	}

	private buildBackdrop(): void {
		const { width, height } = this.scale
		BG_LAYERS.forEach((n, i) => {
			const key = `layer_${String(n).padStart(4, '0')}`
			if (!this.textures.exists(key)) return
			this.bgLayers.push(
				this.add
					.tileSprite(0, 0, width, height, key)
					.setOrigin(0)
					.setDepth(-20 + i),
			)
		})
		// Pull the busy forest back so words and monsters carry the screen.
		this.add
			.rectangle(0, 0, width, height, 0x070b16, 0.4)
			.setOrigin(0)
			.setDepth(-10)
	}

	private laneTop(lane: number): number {
		return this.layout.lanesTop + lane * this.layout.laneH
	}

	/** Y of the monsters' feet on a lane. */
	private laneFeetY(lane: number): number {
		return this.laneTop(lane) + this.layout.laneH - 12
	}

	private spawnX(): number {
		return this.layout.versus
			? this.layout.boardW - 150
			: this.layout.boardW - 70
	}

	private buildLanes(): void {
		const L = this.layout
		const g = this.add.graphics().setDepth(-5)
		for (let i = 0; i < VERSUS.lanes; i++) {
			g.fillStyle(0x000000, i % 2 === 0 ? 0.22 : 0.1)
			g.fillRect(0, this.laneTop(i), L.boardW, L.laneH)
		}
		// Dashed separators.
		g.lineStyle(2, 0x2c3a70, 0.8)
		for (let i = 1; i < VERSUS.lanes; i++) {
			const y = this.laneTop(i)
			for (let x = 0; x < L.boardW; x += 24) {
				g.lineBetween(x, y, x + 12, y)
			}
		}
		// Deadline.
		g.lineStyle(3, COLORS.bad, 0.75)
		const top = L.lanesTop
		const bottom = L.lanesTop + L.laneH * VERSUS.lanes
		for (let y = top; y < bottom; y += 16) {
			g.lineBetween(DEADLINE_X, y, DEADLINE_X, y + 9)
		}
		this.add
			.text(DEADLINE_X + 8, top + 4, 'DEADLINE', {
				fontFamily: 'Retro Font',
				fontSize: '11px',
				color: '#ff8f8f',
			})
			.setDepth(-4)

		this.laneHighlight = this.add
			.rectangle(0, 0, L.boardW, L.laneH, COLORS.wave, 0.12)
			.setOrigin(0)
			.setDepth(-4)
			.setVisible(false)
	}

	private buildHero(): void {
		if (!this.anims.exists('avatar-run')) {
			this.anims.create({
				key: 'avatar-run',
				frames: this.anims.generateFrameNumbers('avatar_run', {
					start: 0,
					end: 7,
				}),
				frameRate: 12,
				repeat: -1,
			})
		}
		if (!this.anims.exists('avatar-hit')) {
			this.anims.create({
				key: 'avatar-hit',
				frames: this.anims.generateFrameNumbers('avatar_hit', {
					start: 0,
					end: 3,
				}),
				frameRate: 14,
				repeat: 0,
			})
		}
		if (!this.anims.exists('avatar-death')) {
			this.anims.create({
				key: 'avatar-death',
				frames: this.anims.generateFrameNumbers('avatar_death', {
					start: 0,
					end: 10,
				}),
				frameRate: 12,
				repeat: 0,
			})
		}
		this.heroHome = HERO_X
		this.hero = this.add
			.sprite(HERO_X, this.laneFeetY(1), 'avatar_run', 0)
			.setOrigin(0.5, 0.74)
			.setScale(1.5)
			.setDepth(14)
		this.hero.play('avatar-run')
	}

	private buildVignette(): void {
		const key = '__vignette'
		if (!this.textures.exists(key)) {
			const size = 256
			const canvas = document.createElement('canvas')
			canvas.width = size
			canvas.height = size
			const ctx = canvas.getContext('2d')
			if (ctx) {
				const g = ctx.createRadialGradient(
					size / 2,
					size / 2,
					size * 0.22,
					size / 2,
					size / 2,
					size * 0.5,
				)
				g.addColorStop(0, 'rgba(255,255,255,0)')
				g.addColorStop(1, 'rgba(255,255,255,1)')
				ctx.fillStyle = g
				ctx.fillRect(0, 0, size, size)
			}
			this.textures.addCanvas(key, canvas)
		}
		const { width, height } = this.scale
		this.vignette = this.add
			.image(width / 2, height / 2, key)
			.setDisplaySize(width, height)
			.setTint(0xff0000)
			.setAlpha(0)
			.setDepth(35)
	}

	// ------------------------------------------------------------- countdown

	private startCountdown(): void {
		this.phase = 'countdown'
		const label = this.add
			.text(this.layout.boardW / 2, 250, '', {
				fontFamily: 'Retro Font',
				fontSize: '84px',
				color: '#ffffff',
			})
			.setOrigin(0.5)
			.setDepth(45)
		this.countdownLabel = label
		const stepMs = Math.max(300, this.cfg.countdownMs / 3)

		const step = (text: string, next: () => void): void => {
			label.setText(text).setScale(1.7).setAlpha(1)
			this.tweens.add({
				targets: label,
				scale: 1,
				alpha: 0.2,
				duration: stepMs * 0.9,
				ease: 'Quad.easeOut',
				onComplete: next,
			})
		}
		step('3', () =>
			step('2', () =>
				step('1', () => {
					label.setText('GO!')
					this.countdownLabel = undefined
					this.phase = 'running'
					this.juice.shake(0.5, 200)
					this.playSfx('levelup')
					this.tweens.add({
						targets: label,
						scale: 2.4,
						alpha: 0,
						duration: 400,
						onComplete: () => label.destroy(),
					})
					if (this.layout.versus) {
						this.hud.feed(
							`Match on. Same words for both.`,
							COLORS.wave,
						)
					}
				}),
			),
		)
	}

	// ------------------------------------------------------------------ input

	private bindInput(): void {
		const kb = this.input.keyboard
		if (!kb) return
		kb.on('keydown', (e: KeyboardEvent) => {
			this.unlockAudio()
			if (this.phase !== 'running' || this.paused || this.settingsOpen)
				return
			if (e.key === 'Backspace') {
				e.preventDefault()
				this.apply(this.arena.backspace())
				return
			}
			if (!/^[a-zA-Z]$/.test(e.key)) return
			e.preventDefault()
			this.apply(this.arena.type(e.key))
		})
		// Realtime: a live match cannot be paused.
		kb.on('keydown-ESC', () => {
			if (this.cfg.mode === 'versus' || this.phase !== 'running') return
			this.togglePause()
		})
		this.input.once('pointerdown', () => this.unlockAudio())
	}

	private unlockAudio(): void {
		if (this.audioUnlocked) return
		this.audioUnlocked = true
		try {
			this.sound.unlock()
		} catch {
			// Non-fatal: the match just stays silent.
		}
	}

	// ----------------------------------------------------------------- update

	update(_time: number, delta: number): void {
		this.juice.update(delta)
		this.hud.update(delta)
		const drift = delta / 1000
		this.bgLayers.forEach((l, i) => {
			l.tilePositionX += drift * (4 + i * 5)
		})

		if (this.phase !== 'running' || this.paused) return
		const dt = Math.min(delta, 50)

		this.link?.update(dt)
		this.apply(this.arena.update(dt))
		this.syncViews()
		this.syncTyping()

		this.hudTick += dt
		if (this.hudTick >= 100) {
			this.hudTick = 0
			this.refreshHud()
		}
	}

	private refreshHud(): void {
		const s = this.arena.state
		this.hud.setScore(s.score)
		this.hud.setClock(this.arena.clockMs)
		this.hud.setStats(s.combo, s.wpm, s.accuracy)
		this.hud.setCharge(this.arena.flawlessStreak)
		this.hud.setInbound(
			this.arena.inbound.map((i) => ({
				kind: i.kind,
				msLeft: Math.max(0, i.landsAtMs - this.arena.clockMs),
			})),
		)
		if (
			this.rival.startedAt > 0 &&
			this.arena.clockMs - this.rival.startedAt > 8000
		) {
			const mins =
				Math.max(10_000, this.arena.clockMs - this.rival.startedAt) /
				60_000
			this.hud.setRivalWpm(Math.round(this.rival.chars / 5 / mins))
		}
	}

	/** Place every monster from its arena progress. */
	private syncViews(): void {
		const span = this.spawnX() - DEADLINE_X
		for (const e of this.arena.enemies) {
			const v = this.views.get(e.id)
			if (!v || v.isDying) continue
			const x = this.spawnX() - span * (e.travel / TUNING.travelDistance)
			v.place(x, this.laneFeetY(e.lane))
			// Nearer to the hero draws in front, so overlaps read correctly.
			if (!this.arena.locked || this.arena.locked.id !== e.id) {
				v.setDepth(10 + (1 - e.travel / TUNING.travelDistance))
			}
		}
	}

	private syncTyping(): void {
		if (!this.link) return
		const lock = this.arena.locked
		const key = lock ? `${lock.word}:${this.arena.caret}` : ''
		if (key === this.lastTyping) return
		const now = this.arena.clockMs
		// Always flush a release immediately; throttle the keystroke stream.
		if (key !== '' && now - this.lastTypingAt < TYPING_SEND_MS) return
		this.lastTyping = key
		this.lastTypingAt = now
		this.link.send(
			lock
				? {
						t: 'typing',
						word: lock.word,
						caret: this.arena.caret,
						lane: lock.lane,
					}
				: { t: 'typing', word: '', caret: 0, lane: -1 },
		)
	}

	// ----------------------------------------------------------------- events

	private apply(events: ArenaEvent[]): void {
		for (const e of events) this.handle(e)
		if (events.length > 0) this.refreshTarget()
	}

	private refreshTarget(): void {
		const lock = this.arena.locked
		this.hud.setTarget(
			lock?.word ?? null,
			this.arena.caret,
			lock ? this.arena.charStates : null,
			lock?.lane ?? 0,
		)
		if (lock)
			this.views
				.get(lock.id)
				?.setProgress(this.arena.caret, this.arena.charStates)
	}

	private handle(e: ArenaEvent): void {
		switch (e.type) {
			case 'spawn':
				return this.onSpawn(e.enemy)
			case 'lock':
				return this.onLock(e.id)
			case 'unlock':
				for (const v of this.views.values()) v.setLocked(false)
				this.laneHighlight.setVisible(false)
				return
			case 'key':
				return this.onKey(e.id, e.correct)
			case 'shieldBreak':
				return this.onShieldBreak(e.id, e.word)
			case 'word':
				return this.onWord(e)
			case 'send':
				return this.onSend(e.kind)
			case 'offset':
				return this.onOffset(e.kind)
			case 'inbound':
				this.hud.feed(
					`${this.cfg.opponentName} sent ${e.kind.toUpperCase()} your way`,
					COLORS.sent,
				)
				this.hud.setInbound(
					this.arena.inbound.map((i) => ({
						kind: i.kind,
						msLeft: i.landsAtMs - this.arena.clockMs,
					})),
				)
				return
			case 'hit':
				return this.onHit(e.id, e.lives)
			case 'dead':
				return this.onDead()
		}
	}

	private onSpawn(enemy: Enemy): void {
		const sent = enemy.origin === 'sent'
		const view = new EnemyView(
			this,
			enemy,
			sent
				? `FROM ${this.cfg.opponentName.toUpperCase().slice(0, 8)}`
				: undefined,
		)
		const span = this.spawnX() - DEADLINE_X
		view.place(
			this.spawnX() - span * (enemy.travel / TUNING.travelDistance),
			this.laneFeetY(enemy.lane),
		)
		view.setDepth(10)
		this.views.set(enemy.id, view)

		view.setAlpha(0).setScale(0.7)
		this.tweens.add({
			targets: view,
			alpha: 1,
			scale: 1,
			duration: 260,
			ease: 'Back.easeOut',
		})
		if (sent) {
			this.particles.burst(view.x, view.y - 40, COLORS.sent, 22, 260)
			this.juice.shake(0.3, 120)
		}
	}

	private onLock(id: number): void {
		const enemy = this.arena.enemies.find((e) => e.id === id)
		const view = this.views.get(id)
		if (!enemy || !view) return
		view.setLocked(true)
		this.laneHighlight
			.setVisible(true)
			.setPosition(0, this.laneTop(enemy.lane))
		this.tweens.add({
			targets: this.hero,
			y: this.laneFeetY(enemy.lane),
			duration: 110,
			ease: 'Quad.easeOut',
		})
	}

	private onKey(id: number, correct: boolean): void {
		const view = this.views.get(id)
		if (correct) {
			view?.hit()
			this.juice.shake(0.12, 80)
			this.playSfx(
				'type',
				1 + Math.min(0.55, this.arena.state.combo * 0.012),
			)
			if (view)
				this.particles.burst(view.x, view.y - 40, COLORS.wave, 4, 140)
			return
		}
		this.juice.shake(0.5, 160)
		this.juice.flash(0xff0000, 80)
		this.playSfx('error')
	}

	private onShieldBreak(id: number, word: string): void {
		const view = this.views.get(id)
		if (!view) return
		view.breakShield()
		view.setWord(word)
		this.particles.burst(view.x, view.y - 40, COLORS.shield, 26, 300)
		this.juice.shake(0.35, 140)
		this.floatText(view.x, view.y - 140, 'SHIELD BROKEN', COLORS.shield, 16)
		view.setLocked(true)
	}

	private onWord(e: Extract<ArenaEvent, { type: 'word' }>): void {
		const view = this.views.get(e.id)
		this.hud.punchCombo()
		this.playSfx('kill')
		if (!view) return
		const { x, y } = view.feet

		this.floatText(
			x,
			y - 100,
			`+${e.earned}`,
			e.flawless ? COLORS.gold : 0xffffff,
			22,
		)
		if (e.flawless) this.floatText(x, y - 156, 'FLAWLESS', COLORS.gold, 13)
		if (!e.killed) return

		this.strike(x, y)
		this.particles.burst(
			x,
			y - 40,
			view.isHeavy ? COLORS.sent : COLORS.wave,
			26,
			320,
		)
		this.juice.shake(e.flawless ? 0.7 : 0.45, 200)
		this.views.delete(e.id)
		view.die()
	}

	private onSend(kind: SendKind): void {
		this.sentCount++
		this.link?.send({ t: 'send', kind })
		this.hud.feed(
			`You sent ${kind.toUpperCase()} to ${this.cfg.opponentName}`,
			COLORS.wave,
		)
		this.hud.setRivalStats(this.sentCount, this.blockedCount)
		const from = { x: this.hero.x + 40, y: this.hero.y - 50 }
		this.projectile(from, this.hud.rivalAnchor, COLORS.sent, () => {
			this.hud.pulseRival(COLORS.sent)
			const a = this.hud.rivalAnchor
			this.particles.burst(a.x, a.y, COLORS.sent, 20, 240)
		})
	}

	private onOffset(kind: SendKind): void {
		this.blockedCount++
		this.hud.setRivalStats(this.sentCount, this.blockedCount)
		this.hud.feed(`Blocked an incoming ${kind.toUpperCase()}`, COLORS.good)
		const a = this.hud.inboundAnchor
		this.floatText(a.x, a.y + 30, 'BLOCKED', COLORS.good, 16)
		this.particles.burst(a.x, a.y + 30, COLORS.good, 18, 220)
		this.hud.setInbound(
			this.arena.inbound.map((i) => ({
				kind: i.kind,
				msLeft: i.landsAtMs - this.arena.clockMs,
			})),
		)
	}

	private onHit(id: number, lives: number): void {
		const view = this.views.get(id)
		if (view) {
			this.particles.burst(view.x, view.y - 40, COLORS.bad, 24, 300)
			this.views.delete(id)
			view.vanish()
		}
		this.hud.setLives(lives)
		this.hud.punchLives()
		this.juice.shake(1, 300)
		this.juice.flash(0xff0000, 140)
		this.playSfx('hurt')
		this.tweens.add({
			targets: this.vignette,
			alpha: { from: 0.7, to: 0 },
			duration: 500,
		})
		this.hero.play('avatar-hit')
		this.hero.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
			if (this.phase !== 'over') this.hero.play('avatar-run')
		})
		this.link?.send({ t: 'life', lives })
		this.hud.feed(`You lost a life. ${lives} left.`, COLORS.bad)
	}

	private onDead(): void {
		this.link?.reportDead()
		this.endMatch(false, 'dead')
	}

	// ------------------------------------------------------------------- link

	private wireLink(): void {
		const link = this.link
		if (!link) return
		link.onPeer((m) => this.onPeer(m))
		link.onOver((youWon, reason) => this.endMatch(youWon, reason))
	}

	private onPeer(m: PeerMsg): void {
		if (this.phase === 'over') return
		switch (m.t) {
			case 'typing': {
				this.hud.setRivalTyping(m.word, m.caret, m.lane)
				const r = this.rival
				if (r.startedAt === 0) r.startedAt = this.arena.clockMs
				// Count every new correct character, whichever word it was on.
				if (m.word === r.lastWord && m.caret > r.lastCaret)
					r.chars += m.caret - r.lastCaret
				else if (m.word !== r.lastWord && m.caret > 0)
					r.chars += m.caret
				r.lastWord = m.word
				r.lastCaret = m.caret
				return
			}
			case 'send': {
				const from = this.hud.rivalAnchor
				const to = this.hud.inboundAnchor
				this.projectile(from, to, COLORS.sent, () =>
					this.apply(this.arena.receive(m.kind)),
				)
				return
			}
			case 'life':
				this.rival.lives = m.lives
				this.hud.setRivalLives(m.lives, this.rival.maxLives)
				this.hud.feed(
					`${this.cfg.opponentName} lost a life. ${m.lives} left.`,
					COLORS.gold,
				)
				this.hud.pulseRival(COLORS.bad)
				this.juice.shake(0.3, 120)
				return
		}
	}

	// ----------------------------------------------------------------- effects

	private floatText(
		x: number,
		y: number,
		text: string,
		color: number,
		size: number,
	): void {
		const t = this.add
			.text(x, y, text, {
				fontFamily: 'Retro Font',
				fontSize: `${size}px`,
				color: hex(color),
			})
			.setOrigin(0.5)
			.setDepth(32)
		this.tweens.add({
			targets: t,
			y: y - 40,
			alpha: { from: 1, to: 0 },
			duration: 800,
			ease: 'Cubic.easeOut',
			onComplete: () => t.destroy(),
		})
	}

	/** The kill: the hero lunges across and a slash flashes on the monster. */
	private strike(x: number, y: number): void {
		const home = this.heroHome
		this.tweens.add({
			targets: this.hero,
			x: Math.min(x - 70, home + 220),
			duration: 70,
			ease: 'Quad.easeOut',
			yoyo: true,
			hold: 30,
			onComplete: () => this.hero.setX(home),
		})
		const g = this.add.graphics().setDepth(31)
		g.lineStyle(5, 0xffffff, 1)
		g.beginPath()
		g.moveTo(x - 46, y - 94)
		g.lineTo(x + 40, y + 6)
		g.strokePath()
		g.lineStyle(2, COLORS.wave, 1)
		g.beginPath()
		g.moveTo(x - 54, y - 86)
		g.lineTo(x + 48, y + 14)
		g.strokePath()
		this.tweens.add({
			targets: g,
			alpha: 0,
			duration: 220,
			onComplete: () => g.destroy(),
		})
	}

	/** A glowing bolt on a curved path, for sends travelling between players. */
	private projectile(
		from: { x: number; y: number },
		to: { x: number; y: number },
		color: number,
		onArrive: () => void,
	): void {
		const bolt = this.add
			.rectangle(from.x, from.y, 16, 16, color)
			.setDepth(34)
		bolt.setStrokeStyle(2, 0xffffff)
		const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 90 }
		const p = { t: 0 }
		this.tweens.add({
			targets: p,
			t: 1,
			duration: 520,
			ease: 'Quad.easeIn',
			onUpdate: () => {
				const u = 1 - p.t
				bolt.x =
					u * u * from.x + 2 * u * p.t * ctrl.x + p.t * p.t * to.x
				bolt.y =
					u * u * from.y + 2 * u * p.t * ctrl.y + p.t * p.t * to.y
				bolt.rotation += 0.3
				this.particles.burst(bolt.x, bolt.y, color, 1, 40)
			},
			onComplete: () => {
				bolt.destroy()
				onArrive()
			},
		})
	}

	// -------------------------------------------------------------------- end

	private endMatch(youWon: boolean, reason: 'dead' | 'forfeit'): void {
		if (this.phase === 'over') return
		this.phase = 'over'
		this.stopSounds()
		this.countdownLabel?.destroy()
		this.countdownLabel = undefined
		this.laneHighlight.setVisible(false)

		if (!youWon) {
			this.hero.play('avatar-death')
			this.juice.shake(1, 400)
		} else {
			this.juice.flash(0x00e676, 200)
		}
		for (const v of this.views.values()) v.setLocked(false)

		const versus = this.cfg.mode === 'versus'
		const s = this.arena.state
		const summary: GameOverSummary = {
			score: s.score,
			wpm: s.wpm,
			accuracy: s.accuracy,
			combo: s.maxCombo,
			words: s.wordsCompleted,
			level: s.level,
			durationSec: this.arena.clockMs / 1000,
			isRecord: false,
			difficulty: DIFFICULTIES[this.cfg.difficulty],
			title: versus
				? youWon
					? {
							text:
								reason === 'forfeit' ? 'THEY LEFT' : 'VICTORY',
							color: '#00e676',
						}
					: { text: 'DEFEATED', color: '#ff5252' }
				: undefined,
			retryLabel: this.cfg.online ? '[ LOBBY ]  ⏎' : undefined,
			retry: () => this.rematch(),
			menu: () => {
				this.link?.close()
				window.dispatchEvent(new CustomEvent('returnToMenu'))
			},
		}
		this.time.delayedCall(youWon ? 500 : 900, () => {
			const modal = new GameOverModal(this, summary)
			this.children.add(modal)
			modal.setDepth(100)
		})
	}

	/** Practice and solo restart with a new deal. Live rooms go via the lobby. */
	private rematch(): void {
		this.link?.close()
		window.dispatchEvent(
			new CustomEvent(this.cfg.online ? 'onlineLobby' : 'hordeRematch'),
		)
	}

	// ------------------------------------------------------------------ pause

	/** Alt-tabbing away pauses a solo run. A live match cannot pause. */
	private onAutoPause(): void {
		if (
			this.cfg.mode === 'solo' &&
			this.phase === 'running' &&
			!this.paused
		) {
			this.pause()
		}
	}

	private togglePause(): void {
		if (this.settingsOpen) return
		if (this.paused) this.resume()
		else this.pause()
	}

	private pause(): void {
		this.paused = true
		this.hero.anims.pause()
		this.tweens.pauseAll()
		this.playSfx('pause')
		this.settingsOpen = true
		const modal = new SettingsModal(this, () => {
			this.settingsOpen = false
			this.settings = loadData().settings
			this.juice.setEnabled(this.settings.screenShake)
			this.resume()
		})
		this.children.add(modal)
		modal.setDepth(100)
	}

	private resume(): void {
		this.paused = false
		this.hero.anims.resume()
		this.tweens.resumeAll()
		this.playSfx('unpause')
	}

	// ------------------------------------------------------------------ audio

	private setupAudio(): void {
		const s = this.settings
		this.bgMusic = this.sound.add('bgMusic', {
			volume: s.muted ? 0 : s.musicVolume,
			loop: true,
		})
		if (!s.muted) this.bgMusic.play()
		const map: Record<string, [string, number]> = {
			type: ['clickSound', 0.22],
			error: ['monsterHitSound', 0.3],
			hurt: ['monsterHitSound', 0.65],
			kill: ['monsterHitSound', 0.5],
			levelup: ['speedUpSound', 0.65],
			pause: ['pauseSound', 0.5],
			unpause: ['unpauseSound', 0.5],
		}
		for (const [logical, [physical, gain]] of Object.entries(map)) {
			if (!this.cache.audio.exists(physical)) continue
			this.sfx[logical] = this.sound.add(physical, {
				volume: s.muted ? 0 : s.sfxVolume * gain,
			})
		}
	}

	private playSfx(key: string, rate = 1): void {
		if (this.settings.muted) return
		const s = this.sfx[key]
		if (!s) return
		if (s instanceof Phaser.Sound.WebAudioSound) s.setRate(rate)
		s.play()
	}

	private stopSounds(): void {
		this.bgMusic?.stop()
		for (const s of Object.values(this.sfx)) s.stop()
	}

	// ---------------------------------------------------------------- shutdown

	shutdown(): void {
		this.game.events.off('yk-autopause', this.onAutoPause, this)
		this.link?.close()
		this.stopSounds()
		this.juice?.setEnabled(false)
		this.tweens.resumeAll()
		this.hud?.destroy()
		this.countdownLabel?.destroy()
		for (const v of this.views.values()) v.destroy()
		this.views.clear()
		this.bgLayers = []
		this.input.keyboard?.removeAllListeners()
		this.phase = 'over'
	}
}
