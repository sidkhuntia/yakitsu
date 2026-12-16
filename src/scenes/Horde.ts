import Phaser from 'phaser'
import { Arena, type ArenaEvent, type Enemy } from '../systems/versus/arena'
import type { SendKind } from '../systems/versus/sendRules'
import { EnemyView, COLORS } from '../systems/horde/EnemyView'
import { ensureSprites, footOrigin } from '../systems/sprites'
import { HordeHud } from '../systems/horde/HordeHud'
import { RunOverlay, type RunSummary } from '../systems/horde/RunOverlay'
import { Scenery } from '../systems/scenery/Scenery'
import { FIELD } from '../systems/scenery/paint'
import { Juice } from '../systems/Juice'
import { Music } from '../systems/music'
import { Sfx, type Cue } from '../systems/sfx'
import { Fx } from '../systems/horde/Fx'
import { SettingsModal } from '../systems/SettingsModal'
import {
	loadData,
	saveDuel,
	saveEndlessRun,
	type Settings,
} from '../systems/persistence'
import {
	DIFFICULTIES,
	ENDLESS,
	TUNING,
	endlessLevel,
	endlessPaceFor,
	endlessWpm,
	type DifficultyProfile,
} from '../systems/tuning'
import type { MatchConfig, MatchLink } from '../net/link'
import type { PeerMsg } from '../net/protocol'

type Phase = 'countdown' | 'running' | 'over'

const HERO_SCALE = 2.5
/** Music tempo at the start of a run; Endless speeds it up with the pace. */
const MUSIC_BPM = 100
/** How often the typing progress is sent to the opponent. */
const TYPING_SEND_MS = 90
/** Same-lane tags closer than this stack upward instead of overlapping. */
const TAG_STACK_PX = 34

const COMBO_MILESTONES = [10, 25, 50, 100]
/** Combo at which the shrine catches fire. */
const FEVER_COMBO = 20

/**
 * `?debug` exposes the scene to test scripts. Read at load, because the lobby
 * rewrites the query string to `?room=CODE` before a match starts.
 */
const DEBUG_HANDLE =
	import.meta.env.DEV || new URLSearchParams(location.search).has('debug')

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`
const pad = (n: number): string =>
	String(Math.max(0, Math.floor(n))).padStart(6, '0')
const clock = (ms: number): string => {
	const s = Math.floor(ms / 1000)
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The battlefield: monsters walk four lanes toward the shrine, and typing the
 * word over one strikes it down.
 *
 * Runs as Endless (solo, until the lanterns go out) or as a duel through a
 * `MatchLink` (a friend over a WebSocket, or the practice bot). The scene is
 * presentation and input only; every rule lives in `Arena`.
 */
export default class Horde extends Phaser.Scene {
	private cfg!: MatchConfig
	private arena!: Arena
	private difficulty!: DifficultyProfile
	private hud!: HordeHud
	private scenery!: Scenery
	private juice!: Juice
	private particles!: Fx
	private settings!: Settings
	private link: MatchLink | null = null

	private views = new Map<number, EnemyView>()
	private hero!: Phaser.GameObjects.Sprite
	private heroLane = 1

	private phase: Phase = 'countdown'
	private paused = false
	private settingsOpen = false
	private countdownLabel?: Phaser.GameObjects.Text
	private audioUnlocked = false

	private lastTyping = ''
	private lastTypingAt = 0
	private hudTick = 0
	private level = 1
	/** Scenery scroll, px/s: the run's speed made visible, like the dino's ground. */
	private scroll = 75
	private firstKill = false
	private milestone = 0
	private fever = false

	private rival = {
		lives: 0,
		chars: 0,
		lastWord: '',
		lastCaret: 0,
		startedAt: 0,
	}
	private sentCount = 0
	private blockedCount = 0

	private music?: Music
	private synth!: Sfx

	constructor() {
		super('Horde')
	}

	init(): void {
		this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.shutdown, this)
	}

	private get versus(): boolean {
		return this.cfg.mode === 'versus'
	}

	// ------------------------------------------------------------------ setup

	create(): void {
		const cfg = this.registry.get('match') as MatchConfig | undefined
		this.cfg = cfg ?? {
			mode: 'solo',
			seed: (Math.random() * 0xffffffff) >>> 0,
			difficulty: 'easy',
			playerIndex: 0,
			opponentName: 'Rival',
			countdownMs: 1500,
			link: null,
		}
		this.link = this.cfg.link
		this.difficulty = this.versus
			? (DIFFICULTIES[this.cfg.difficulty] ?? DIFFICULTIES.medium)
			: { ...ENDLESS, id: this.cfg.difficulty }

		this.settings = loadData().settings
		this.arena = new Arena({
			seed: this.cfg.seed,
			playerIndex: this.cfg.playerIndex,
			difficulty: this.difficulty,
			// A live match is only fair if both boards are the same, so assist is
			// off unless the room agreed to a handicap.
			assistLevel:
				this.versus && !this.cfg.handicap
					? 1
					: this.settings.assistLevel,
			thesaurus: window.THESAURUS,
			pace: this.versus ? undefined : endlessPaceFor(this.difficulty.id),
		})
		this.views.clear()
		this.rival = {
			lives: this.difficulty.lives,
			chars: 0,
			lastWord: '',
			lastCaret: 0,
			startedAt: 0,
		}
		this.sentCount = 0
		this.blockedCount = 0
		this.level = 1
		this.scroll = 75
		this.firstKill = false
		this.milestone = 0
		this.fever = false
		this.lastTyping = ''

		this.juice = new Juice(this, this.settings.screenShake)
		this.particles = new Fx(this)
		ensureSprites(this)

		this.cameras.main.setBackgroundColor('#0a0919')
		this.scenery = new Scenery(this)
		this.buildHero()

		this.hud = new HordeHud(this, {
			versus: this.versus,
			maxLives: this.difficulty.lives,
			opponentName: this.cfg.opponentName,
			best: loadData().endless.best,
		})
		this.hud.setCharge(0)
		this.hud.setRivalLives(this.rival.lives)
		this.hud.hint(
			this.versus
				? 'Flawless words attack your rival  ·  8+ letters send a SCRAMBLE  ·  5 flawless in a row send a SHIELD'
				: 'Type the word above a monster to strike it  ·  Backspace drops your target  ·  Esc pauses',
		)

		this.game.events.on('yk-autopause', this.onAutoPause, this)
		this.wireLink()
		this.setupAudio()
		this.bindInput()
		this.phase = 'countdown'
		this.paused = false
		this.settingsOpen = false
		this.startCountdown()

		if (DEBUG_HANDLE) {
			;(window as unknown as Record<string, unknown>).__horde = this
		}
	}

	/** Test handle: the live arena. */
	get debugArena(): Arena {
		return this.arena
	}

	private buildHero(): void {
		this.heroLane = 1
		this.hero = this.add
			.sprite(FIELD.heroX, FIELD.laneFeet[1], 'hero_run', 0)
			.setOrigin(...footOrigin('hero'))
			.setScale(HERO_SCALE * FIELD.laneScale[1])
			.setDepth(14)
		this.hero.play('hero_run')
	}

	private moveHero(lane: number): void {
		if (lane === this.heroLane) return
		this.heroLane = lane
		this.tweens.add({
			targets: this.hero,
			y: FIELD.laneFeet[lane],
			scale: HERO_SCALE * FIELD.laneScale[lane],
			duration: 110,
			ease: 'Quad.easeOut',
		})
	}

	// ------------------------------------------------------------- countdown

	private startCountdown(): void {
		const label = this.add
			.text(640, 330, '', {
				fontFamily: 'Silkscreen',
				fontSize: '96px',
				color: '#ffffff',
				stroke: '#0a0818',
				strokeThickness: 12,
			})
			.setOrigin(0.5)
			.setDepth(45)
		this.countdownLabel = label
		if (this.versus) this.faceOff()
		const steps = this.versus ? ['3', '2', '1'] : ['READY']
		const stepMs = Math.max(300, this.cfg.countdownMs / steps.length)

		const run = (i: number): void => {
			if (i >= steps.length) return this.go(label)
			label.setText(steps[i]).setScale(1.7).setAlpha(1)
			this.cue('tick')
			this.tweens.add({
				targets: label,
				scale: 1,
				alpha: 0.3,
				duration: stepMs * 0.9,
				ease: 'Quad.easeOut',
				onComplete: () => run(i + 1),
			})
		}
		run(0)
	}

	/** The duel intro: both names facing off over the countdown. */
	private faceOff(): void {
		const style = (color: string) => ({
			fontFamily: 'Silkscreen',
			fontSize: '40px',
			color,
			stroke: '#0a0818',
			strokeThickness: 8,
		})
		const you = this.add
			.text(600, 214, 'YOU', style(hex(COLORS.wave)))
			.setOrigin(1, 0.5)
			.setDepth(45)
		const vs = this.add
			.text(640, 214, 'VS', style(hex(COLORS.sent)))
			.setOrigin(0.5)
			.setDepth(45)
			.setFontSize(26)
		const them = this.add
			.text(
				680,
				214,
				this.cfg.opponentName.toUpperCase().slice(0, 12),
				style(hex(COLORS.gold)),
			)
			.setOrigin(0, 0.5)
			.setDepth(45)
		this.tweens.add({
			targets: you,
			x: { from: 300, to: 600 },
			duration: 380,
			ease: 'Back.easeOut',
		})
		this.tweens.add({
			targets: them,
			x: { from: 980, to: 680 },
			duration: 380,
			ease: 'Back.easeOut',
		})
		this.tweens.add({
			targets: vs,
			scale: { from: 3, to: 1 },
			duration: 300,
			delay: 260,
			ease: 'Back.easeOut',
		})
		this.tweens.add({
			targets: [you, vs, them],
			alpha: 0,
			delay: this.cfg.countdownMs,
			duration: 300,
			onComplete: () => [you, vs, them].forEach((t) => t.destroy()),
		})
	}

	private go(label: Phaser.GameObjects.Text): void {
		label.setText('GO!').setColor(hex(COLORS.wave)).setAlpha(1)
		this.countdownLabel = undefined
		this.phase = 'running'
		this.music?.setIntensity(1)
		this.juice.shake(0.5, 200)
		this.cue('go')
		this.tweens.add({
			targets: label,
			scale: 2.4,
			alpha: 0,
			duration: 420,
			onComplete: () => label.destroy(),
		})
		if (this.versus) this.time.delayedCall(15000, () => this.hud.hint(null))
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
			const protectedBefore = this.arena.state.hasShield
			this.apply(this.arena.type(e.key))
			if (protectedBefore && !this.arena.state.hasShield)
				this.hud.toast('SHIELD USED', COLORS.good)
		})
		// Realtime: a live match cannot be paused.
		kb.on('keydown-ESC', () => {
			if (this.versus || this.phase !== 'running') return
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
		const moving = this.phase === 'running' && !this.paused
		this.scenery.update(
			delta,
			this.phase === 'over' ? 0 : moving ? this.scroll : 30,
		)

		if (!moving) return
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
		const fever = s.combo >= FEVER_COMBO
		if (fever && !this.fever) {
			this.hud.toast('SPIRIT FEVER!', 0xffc14d)
			this.cue('fever')
		}
		if (fever !== this.fever) this.music?.setIntensity(fever ? 2 : 1)
		this.fever = fever
		this.scenery.setFever(fever)
		this.hud.setInbound(
			this.arena.inbound.map((i) => ({
				kind: i.kind,
				msLeft: Math.max(0, i.landsAtMs - this.arena.clockMs),
			})),
		)
		if (!this.versus) {
			// Endless speeds up every frame; each level is a small fanfare.
			const wpm = endlessWpm(this.arena.clockMs, this.difficulty.id)
			const level = endlessLevel(this.arena.clockMs)
			this.hud.setPace(
				level,
				Math.round(wpm),
				this.arena.state.perfectStreak,
				this.arena.state.hasShield,
			)
			this.scroll = 40 + wpm * 1.4
			this.music?.setTempo(MUSIC_BPM + (wpm - 25) * 0.7)
			if (level !== this.level) {
				this.level = level
				const unlock: Record<number, string> = {
					4: 'KAPPA ACCELERATE',
					7: 'KASA RESIST KNOCKBACK',
					11: 'BAKENEKO DASH ON TYPOS',
					15: 'MIXED WAVES',
				}
				this.hud.toast(
					[`LEVEL ${level}`, unlock[level]]
						.filter(Boolean)
						.join(' · '),
					COLORS.wave,
				)
				this.cue('speedup')
			}
		}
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

	private xFor(e: Enemy): number {
		return (
			FIELD.spawnX -
			(FIELD.spawnX - FIELD.barrierX) * (e.travel / TUNING.travelDistance)
		)
	}

	/** Place every monster from its arena progress, and keep tags from colliding. */
	private syncViews(): void {
		const placed: EnemyView[][] = [[], [], [], []]
		const enemies = [...this.arena.enemies].sort(
			(a, b) => b.travel - a.travel,
		)
		const lockedId = this.arena.locked?.id
		for (const e of enemies) {
			const v = this.views.get(e.id)
			if (!v || v.isDying) continue
			v.place(this.xFor(e), FIELD.laneFeet[e.lane])
			// Nearer to the hero draws in front, so overlaps read correctly.
			if (e.id !== lockedId)
				v.setDepth(
					10 + e.lane * 0.1 + e.travel / TUNING.travelDistance / 100,
				)

			const lane = placed[e.lane]
			let lift = 0
			const clash = (o: EnemyView): boolean =>
				Math.abs(o.x - v.x) < (o.tagSpan + v.tagSpan) / 2 + 6 &&
				o.tagLiftPx === lift
			while (lift < TAG_STACK_PX * 3 && lane.some(clash))
				lift += TAG_STACK_PX
			v.setTagLift(lift)
			lane.push(v)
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
		if (events.length === 0) return
		const lock = this.arena.locked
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
				this.scenery.focus(null)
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
				this.cue('incoming')
				this.hud.toast(
					`${this.cfg.opponentName.toUpperCase()} SENT A ${e.kind.toUpperCase()}!`,
					COLORS.sent,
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
			FIELD.laneScale[enemy.lane],
			sent
				? `FROM ${this.cfg.opponentName.toUpperCase().slice(0, 8)}`
				: undefined,
		)
		view.place(this.xFor(enemy), FIELD.laneFeet[enemy.lane])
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
			const at = { x: view.x, y: view.y - 40 }
			this.projectile(this.hud.inboundAnchor(0), at, COLORS.sent, () => {
				this.particles.burst(at.x, at.y, COLORS.sent, 22, 260)
				this.juice.shake(0.3, 120)
			})
		}
	}

	private onLock(id: number): void {
		const enemy = this.arena.enemies.find((e) => e.id === id)
		const view = this.views.get(id)
		if (!enemy || !view) return
		view.setLocked(true)
		this.scenery.focus(enemy.lane)
		this.moveHero(enemy.lane)
	}

	private onKey(id: number, correct: boolean): void {
		const view = this.views.get(id)
		if (correct) {
			view?.hit()
			this.juice.shake(0.12, 80)
			this.cue('type', this.arena.state.combo)
			if (view)
				this.particles.burst(view.x, view.y - 40, COLORS.wave, 4, 140)
			return
		}
		const enemy = this.arena.locked
		if (
			view &&
			enemy?.personality &&
			enemy.reactionAtMs === this.arena.clockMs
		) {
			const reaction = {
				oni: 'SURGE',
				kappa: 'BURST',
				kasa: 'GUARD',
				bakeneko: 'DASH',
			}
			this.floatText(
				view.x,
				view.y - 120,
				reaction[enemy.personality],
				COLORS.bad,
				14,
			)
		}
		this.juice.shake(0.5, 160)
		this.juice.flash(0xff0000, 80)
		this.cue('miss')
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
		this.cue('kill', this.arena.state.combo)
		if (!this.firstKill && !this.versus) {
			this.firstKill = true
			this.hud.hint(null)
		}
		const combo = this.arena.state.combo
		if (combo < this.milestone) this.milestone = 0
		const next = COMBO_MILESTONES.find(
			(m) => m > this.milestone && combo >= m,
		)
		if (next) {
			this.milestone = next
			this.hud.toast(`x${next} COMBO!`, COLORS.gold)
			this.juice.flash(0xffb300, 90)
		}
		if (!view) return
		const { x, y } = view.feet

		this.floatText(
			x,
			y - 100,
			`+${e.earned}`,
			e.flawless ? COLORS.gold : 0xffffff,
			22,
		)
		if (e.flawless) this.floatText(x, y - 150, 'FLAWLESS', COLORS.gold, 13)
		if (!e.killed) return

		this.strike(x, y)
		this.particles.burst(
			x,
			y - 40,
			view.isHeavy ? COLORS.sent : COLORS.wave,
			this.arena.state.perfectStreak >= 20
				? 48
				: this.arena.state.perfectStreak >= 3
					? 34
					: 26,
			320,
		)
		this.juice.shake(e.flawless ? 0.7 : 0.45, 200)
		this.views.delete(e.id)
		view.die()
	}

	private onSend(kind: SendKind): void {
		if (!this.versus) return
		this.sentCount++
		this.link?.send({ t: 'send', kind })
		this.cue('send')
		const from = { x: this.hero.x + 30, y: this.hero.y - 60 }
		this.floatText(
			from.x + 40,
			from.y - 30,
			`${kind.toUpperCase()} →`,
			COLORS.sent,
			14,
		)
		this.projectile(from, this.hud.rivalAnchor, COLORS.sent, () => {
			this.hud.pulseRival(COLORS.sent)
			const a = this.hud.rivalAnchor
			this.particles.burst(a.x, a.y, COLORS.sent, 20, 240)
		})
	}

	private onOffset(kind: SendKind): void {
		this.blockedCount++
		this.cue('blocked')
		this.hud.toast(`BLOCKED A ${kind.toUpperCase()}`, COLORS.good)
		const a = this.hud.inboundAnchor(0)
		this.particles.burst(a.x, a.y, COLORS.good, 18, 220)
	}

	private onHit(id: number, lives: number): void {
		const view = this.views.get(id)
		if (view) {
			this.particles.burst(view.x, view.y - 40, COLORS.bad, 24, 300)
			this.scenery.breach(view.lane)
			this.views.delete(id)
			view.vanish()
		}
		this.hud.setLives(lives)
		this.hud.punchLives()
		this.juice.shake(1, 300)
		this.juice.flash(0xff0000, 160)
		this.cue('hurt')
		this.hero.play('hero_hit')
		this.hero.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
			if (this.phase !== 'over') this.hero.play('hero_run')
		})
		this.link?.send({ t: 'life', lives })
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
				this.hud.setRivalTyping(m.word, m.caret)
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
				const to = this.hud.inboundAnchor(this.arena.inbound.length)
				this.projectile(this.hud.rivalAnchor, to, COLORS.sent, () =>
					this.apply(this.arena.receive(m.kind)),
				)
				return
			}
			case 'life':
				this.rival.lives = m.lives
				this.hud.setRivalLives(m.lives)
				this.hud.toast(
					`${this.cfg.opponentName.toUpperCase()} LOST A LIFE`,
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
				fontFamily: 'Silkscreen',
				fontSize: `${size}px`,
				color: hex(color),
				stroke: '#0a0818',
				strokeThickness: 4,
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

	/** The kill: the hero lunges and a slash flashes across the monster. */
	private strike(x: number, y: number): void {
		const home = FIELD.heroX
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
		g.lineStyle(6, 0xffffff, 1)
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

	/** A glowing bolt on a curved path, for attacks travelling between players. */
	private projectile(
		from: { x: number; y: number },
		to: { x: number; y: number },
		color: number,
		onArrive: () => void,
	): void {
		const glow = this.add
			.image(from.x, from.y, 'sc_glow')
			.setScale(0.9)
			.setTint(color)
			.setBlendMode(Phaser.BlendModes.ADD)
			.setDepth(34)
		const bolt = this.add
			.rectangle(from.x, from.y, 12, 12, 0xffffff)
			.setDepth(35)
		bolt.setStrokeStyle(3, color)
		const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 110 }
		const p = { t: 0 }
		this.tweens.add({
			targets: p,
			t: 1,
			duration: 520,
			ease: 'Quad.easeIn',
			onUpdate: () => {
				const u = 1 - p.t
				const x =
					u * u * from.x + 2 * u * p.t * ctrl.x + p.t * p.t * to.x
				const y =
					u * u * from.y + 2 * u * p.t * ctrl.y + p.t * p.t * to.y
				bolt.setPosition(x, y)
				glow.setPosition(x, y)
				bolt.rotation += 0.3
				this.particles.burst(x, y, color, 1, 40)
			},
			onComplete: () => {
				bolt.destroy()
				glow.destroy()
				// A match can end mid-flight; landing then must not touch the arena.
				if (this.phase !== 'over') onArrive()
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
		this.scenery.focus(null)
		for (const v of this.views.values()) v.setLocked(false)

		this.cue(youWon ? 'win' : 'lose')
		if (!youWon) {
			this.hero.play('hero_death')
			this.scenery.extinguish()
			this.juice.shake(1, 400)
		} else {
			this.juice.flash(0x00e676, 200)
		}

		const s = this.arena.state
		const durationMs = this.arena.clockMs
		const stats: [string, string][] = [
			['WPM', String(s.wpm)],
			['ACCURACY', `${s.accuracy}%`],
			['BEST COMBO', `x${s.maxCombo}`],
		]
		let summary: RunSummary
		const menu = (): void => {
			this.link?.close()
			window.dispatchEvent(new CustomEvent('returnToMenu'))
		}
		if (this.versus) {
			if (this.cfg.online) saveDuel(youWon)
			summary = {
				title: youWon
					? reason === 'forfeit'
						? 'THEY LEFT'
						: 'VICTORY'
					: 'DEFEATED',
				titleColor: youWon ? COLORS.good : COLORS.bad,
				score: s.score,
				scoreNote: youWon
					? `YOU OUTLASTED ${this.cfg.opponentName.toUpperCase()}`
					: `${this.cfg.opponentName.toUpperCase()} OUTLASTED YOU`,
				scoreNoteColor: youWon ? COLORS.gold : 0xa59bd0,
				stats: [
					...stats,
					['SENT', String(this.sentCount)],
					['BLOCKED', String(this.blockedCount)],
				],
				againLabel: this.cfg.online ? 'ENTER  lobby' : 'ENTER  rematch',
				again: () => this.rematch(),
				menu,
			}
		} else {
			const previous = saveEndlessRun({
				score: s.score,
				wpm: s.wpm,
				maxCombo: s.maxCombo,
				words: s.wordsCompleted,
				durationMs,
			})
			const record = s.score > previous && s.score > 0
			summary = {
				title: 'GAME OVER',
				titleColor: COLORS.bad,
				score: s.score,
				scoreNote: record ? 'NEW HIGH SCORE!' : `HI ${pad(previous)}`,
				scoreNoteColor: record ? COLORS.gold : 0xa59bd0,
				stats: [
					...stats,
					['WORDS', String(s.wordsCompleted)],
					['TIME', clock(durationMs)],
				],
				againLabel: 'SPACE  run again',
				again: () => this.rematch(),
				menu,
			}
		}
		this.time.delayedCall(
			youWon ? 500 : 900,
			() => new RunOverlay(this, summary),
		)
	}

	/** Endless and practice restart with a new deal. Live rooms go via the lobby. */
	private rematch(): void {
		this.link?.close()
		window.dispatchEvent(
			new CustomEvent(this.cfg.online ? 'onlineLobby' : 'hordeRematch'),
		)
	}

	// ------------------------------------------------------------------ pause

	/** Alt-tabbing away pauses an endless run. A live match cannot pause. */
	private onAutoPause(): void {
		if (!this.versus && this.phase === 'running' && !this.paused)
			this.pause()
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
		this.cue('pause')
		this.music?.stop()
		this.settingsOpen = true
		const modal = new SettingsModal(
			this,
			() => {
				this.settingsOpen = false
				this.settings = loadData().settings
				this.juice.setEnabled(this.settings.screenShake)
				this.synth.setVolume(
					this.settings.muted ? 0 : this.settings.sfxVolume * 0.5,
				)
				this.music?.setVolume(
					this.settings.muted ? 0 : this.settings.musicVolume,
				)
				this.resume()
			},
			() => this.cue('click'),
		)
		this.children.add(modal)
		modal.setDepth(100)
	}

	private resume(): void {
		this.paused = false
		this.hero.anims.resume()
		this.tweens.resumeAll()
		this.cue('unpause')
		if (this.phase !== 'over') this.music?.start()
	}

	// ------------------------------------------------------------------ audio

	private setupAudio(): void {
		const s = this.settings
		const ctx =
			this.sound instanceof Phaser.Sound.WebAudioSoundManager
				? this.sound.context
				: null
		this.synth = new Sfx(ctx, s.muted ? 0 : s.sfxVolume * 0.5)
		this.music = new Music(ctx, s.muted ? 0 : s.musicVolume)
		this.music.setTempo(MUSIC_BPM)
		this.music.start()
	}

	private cue(cue: Cue, level = 0): void {
		if (!this.settings.muted) this.synth.play(cue, level)
	}

	private stopSounds(): void {
		this.music?.stop()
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
		this.input.keyboard?.removeAllListeners()
		this.phase = 'over'
	}
}
